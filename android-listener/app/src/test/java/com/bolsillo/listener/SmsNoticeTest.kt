package com.bolsillo.listener

import org.junit.Assert.*
import org.junit.Test

class SmsNoticeTest {
    private val now = 2 * 86_400_000L
    private val yesterday = SmsNotice("Bancolombia: Transferiste $10,000.00 desde tu cuenta *1111 el 28/11/26 a las 22:59.", now - 35_000_000, sender = "Banco")
    private val qr = SmsNotice("Bancolombia: CLIENTE EJEMPLO pagaste $10,000.00 por codigo QR desde tu cuenta *1111 a la llave @tienda el 29/11/2026 a las 08:41. Dudas al 00000000.", now - 120_000, sender = "Banco")

    @Test fun groupedConversationDeliversOnlyCurrentPayment() {
        val selected = SmsNotice.latest(listOf(yesterday, qr), emptyList(), "", yesterday.text, now)
        assertEquals(qr, selected)
        assertEquals("Bancolombia: Pagaste $10,000.00 en Pago con QR desde tu cuenta el 29/11/2026 a las 08:41.", selected?.paymentBody())
        val block = yesterday.text + "\n" + qr.text
        assertEquals(qr, SmsNotice.latest(listOf(qr.copy(text = block)), emptyList(), "", "", now))
        assertEquals(listOf(qr), SmsNotice.recoverable(listOf(qr.copy(text = block)), 0, now))
        assertEquals(qr.text, SmsNotice.latest(emptyList(), emptyList(), "", block, now)?.text)
        assertEquals(qr.text, SmsNotice.latest(emptyList(), listOf(yesterday.text, qr.text), "", "", now)?.text)
    }

    @Test fun newerOtpAndOutgoingReplyDoNotReplayOldPayment() {
        val otp = SmsNotice("Tu código de verificación para pagar $20.000 es 000000.", now)
        assertEquals(otp, SmsNotice.latest(listOf(qr, otp), emptyList(), "", qr.text, now))
        assertTrue(IngestWorker.isUnconfirmed(otp.text))
        assertNull(SmsNotice.latest(listOf(qr, otp.copy(incoming = false)), emptyList(), "", qr.text, now))
    }

    @Test fun reconnectPicksRecentBankMessagesSinceOptIn() {
        val newer = qr.copy(timestamp = now)
        val visible = listOf(yesterday, qr, newer, newer.copy(incoming = false), newer.copy(text = "El almuerzo cuesta $10000"))
        assertEquals(listOf(qr, newer), SmsNotice.recoverable(visible, 0, now))
        assertEquals(listOf(newer), SmsNotice.recoverable(visible, now - 30_000, now))
    }

    @Test fun childSummaryAndReconnectShareIdButTwoPaymentsHaveDifferentIds() {
        val id = qr.deliveryId("mensajes", "child")
        assertEquals(id, qr.deliveryId("mensajes", "summary"))
        assertNotEquals(id, qr.copy(timestamp = now).deliveryId("mensajes", "child"))
        assertNotEquals(id, yesterday.deliveryId("mensajes", "child"))
    }
}
