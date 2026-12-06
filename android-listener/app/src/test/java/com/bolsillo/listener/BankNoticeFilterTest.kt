package com.bolsillo.listener

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertEquals
import org.junit.Test

class BankNoticeFilterTest {
    @Test
    fun readsApprovedNequiPaymentWithPlainAmountInTitleOrBody() {
        val raw = "Pago APROBADO por 2300 en X tienda el 28/11/2026 a las 20:45"
        val formatted = raw.replace("2300", "$2300")
        assertTrue(IngestWorker.hasMoneyAmount(raw))
        assertEquals(formatted, IngestWorker.paymentText("Pago APROBADO", listOf(raw.substringAfter("APROBADO "))))
        assertEquals("Nequi " + formatted, IngestWorker.paymentText("Nequi", listOf("Abre la app", raw)))
        assertEquals(formatted, IngestWorker.paymentText(raw, emptyList()))
        assertFalse(IngestWorker.hasMoneyAmount("Nequi: referencia 2300 a las 20:45"))
    }
    @Test
    fun ignoresRejectedPurchasesAndVerificationCodesEvenWithAmounts() {
        for (notice in listOf(
            "Tu compra por $85.000 fue rechazada en EXITO.",
            "Código de verificación para pagar $53.900 a Claro.",
            "Tu clave dinámica para pagar $85.000 es 432981.",
            "Tu transferencia de $100.000 no se completó.",
            "Tu compra de $85.000 no ha sido aprobada.",
            "Tu código es 432981 para confirmar la compra de $85.000.",
        )) {
            assertTrue(notice, IngestWorker.hasMoneyAmount(notice))
            assertTrue(notice, IngestWorker.isUnconfirmed(notice))
        }
    }

    @Test
    fun allowsCompletedTransactions() {
        for (notice in listOf(
            "Compra aprobada por $85.000 con tu tarjeta *1234.",
            "Pagaste $53.900 a Claro.",
            "Transferiste $100.000 de Bancolombia a tu cuenta Nequi.",
            "Recibiste $30.000 de nómina.",
        )) {
            assertTrue(notice, IngestWorker.hasMoneyAmount(notice))
            assertFalse(notice, IngestWorker.isUnconfirmed(notice))
        }
    }
}
