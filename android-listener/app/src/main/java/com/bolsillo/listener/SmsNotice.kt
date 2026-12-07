package com.bolsillo.listener

import java.security.MessageDigest

internal data class SmsNotice(val text: String, val timestamp: Long, val incoming: Boolean = true, val sender: String = "") {
    // El mismo SMS puede reaparecer con otro postTime al actualizarse la conversación.
    fun deliveryId(pkg: String, thread: String): String {
        val material = listOf(pkg, sender.ifBlank { thread }, timestamp.toString(), text).joinToString("\u0000")
        return "sms-" + MessageDigest.getInstance("SHA-256").digest(material.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
    }

    val qrPayment get() = bancolombiaQr.matchEntire(text)
    fun paymentBody(): String {
        val match = qrPayment ?: return text
        val (amount, date, hour) = match.destructured
        return "Bancolombia: Pagaste $amount en Pago con QR desde tu cuenta el $date a las $hour."
    }

    companion object {
        private val bankHeader = Regex("""\bBancolombia\s*:""", RegexOption.IGNORE_CASE)
        // El nombre del cliente, la llave del destinatario y el teléfono de soporte no describen el gasto.
        private val bancolombiaQr = Regex(
            """Bancolombia:\s*[^:]{0,120}?\bpagaste\s+(\$\s*[\d.,]+)\s+por\s+c[oó]digo\s+QR\s+desde\s+tu\s+cuenta\s+\*\d+\s+a\s+la\s+llave\s+\S+\s+el\s+(\d{1,2}/\d{1,2}/(?:\d{4}|\d{2}))\s+a\s+las\s+(\d{1,2}:\d{2})\b.*""",
            setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL),
        )

        private fun lastBankText(body: String): String {
            val last = bankHeader.findAll(body).drop(1).lastOrNull() ?: return body
            return body.substring(last.range.first)
        }

        fun latest(messages: List<SmsNotice>, lines: List<String>, short: String, big: String, posted: Long): SmsNotice? {
            if (messages.isNotEmpty()) {
                val last = messages.last()
                return last.takeIf { it.incoming && it.text.isNotBlank() }?.copy(text = lastBankText(last.text))
            }
            val body = lines.lastOrNull { it.isNotBlank() } ?: if (IngestWorker.isUnconfirmed(short)) short else big.ifBlank { short }
            return body.takeIf { it.isNotBlank() }?.let { SmsNotice(lastBankText(it).trim(), posted) }
        }

        private val bankHeaderForRecovery = Regex("""^\s*(?:Bancolombia|Nequi|Davivienda|DaviPlata|Banco de Bogot[aá]|BBVA|Nu)\s*:""", RegexOption.IGNORE_CASE)

        fun recoverable(messages: List<SmsNotice>, enabledAt: Long, now: Long) = messages.filter {
            it.incoming && canRecover(it.timestamp, enabledAt, now) && bankHeaderForRecovery.containsMatchIn(it.text)
        }.map { it.copy(text = lastBankText(it.text)) }

        fun canRecover(timestamp: Long, enabledAt: Long, now: Long): Boolean =
            timestamp >= enabledAt && timestamp in (now - 15 * 60_000L)..now
    }
}
