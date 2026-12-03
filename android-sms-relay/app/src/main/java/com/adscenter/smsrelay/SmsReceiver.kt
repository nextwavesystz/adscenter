package com.adscenter.smsrelay

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony

class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return

        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent)
        if (messages.isNullOrEmpty()) return

        val grouped = LinkedHashMap<String, StringBuilder>()
        for (sms in messages) {
            val sender = sms.displayOriginatingAddress ?: sms.originatingAddress ?: "SMS"
            val builder = grouped.getOrPut(sender) { StringBuilder() }
            builder.append(sms.messageBody ?: "")
        }

        val pendingResult = goAsync()
        Thread {
            try {
                for ((sender, bodyBuilder) in grouped) {
                    RelayConfig.dispatchIfMatching(
                        context = context,
                        sender = sender,
                        body = bodyBuilder.toString(),
                        sourceTag = "SMS",
                    )
                }
            } finally {
                pendingResult.finish()
            }
        }.start()
    }
}
