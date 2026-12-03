package com.adscenter.smsrelay

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private lateinit var tvStatusBadge: TextView
    private lateinit var etWebhookUrl: EditText
    private lateinit var etSecretKey: EditText
    private lateinit var cbFilterSelcom: CheckBox
    private lateinit var tvLogs: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        tvStatusBadge = findViewById(R.id.tvStatusBadge)
        etWebhookUrl = findViewById(R.id.etWebhookUrl)
        etSecretKey = findViewById(R.id.etSecretKey)
        cbFilterSelcom = findViewById(R.id.cbFilterSelcom)
        tvLogs = findViewById(R.id.tvLogs)

        etWebhookUrl.setText(RelayConfig.getWebhookUrl(this))
        etSecretKey.setText(RelayConfig.getSecret(this))
        cbFilterSelcom.isChecked = RelayConfig.isFilterSelcomOnly(this)

        findViewById<Button>(R.id.btnSaveStart).setOnClickListener {
            saveAndActivateRelay()
        }

        findViewById<Button>(R.id.btnNotificationBackup).setOnClickListener {
            try {
                startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            } catch (_: Exception) {
                Toast.makeText(this, "Fungua Settings -> Notification access.", Toast.LENGTH_LONG).show()
            }
        }

        findViewById<Button>(R.id.btnBattery).setOnClickListener {
            requestBatteryOptimizationIgnore()
        }

        findViewById<Button>(R.id.btnTestConnection).setOnClickListener {
            sendConnectionTest()
        }

        findViewById<Button>(R.id.btnStopRelay).setOnClickListener {
            RelayConfig.saveSettings(
                this,
                etWebhookUrl.text.toString(),
                etSecretKey.text.toString(),
                cbFilterSelcom.isChecked,
                enabled = false,
            )
            stopService(Intent(this, RelayForegroundService::class.java))
            refreshStatusAndLogs()
            Toast.makeText(this, "Huduma imesimamishwa.", Toast.LENGTH_SHORT).show()
        }

        refreshStatusAndLogs()
    }

    override fun onResume() {
        super.onResume()
        refreshStatusAndLogs()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        refreshStatusAndLogs()
        if (requestCode == REQ_PERMISSIONS) {
            startRelayServiceIfReady()
        }
    }

    private fun saveAndActivateRelay() {
        val rawUrl = etWebhookUrl.text.toString().trim()
        val rawSecret = etSecretKey.text.toString().trim()

        val (cleanUrl, cleanSecret) = RelayConfig.saveSettings(
            this,
            rawUrl,
            rawSecret,
            cbFilterSelcom.isChecked,
            enabled = true,
        )
        etWebhookUrl.setText(cleanUrl)
        etSecretKey.setText(cleanSecret)

        if (cleanUrl.isBlank() || cleanSecret.isBlank()) {
            Toast.makeText(this, "Weka Webhook URL na Secret Key kwanza.", Toast.LENGTH_LONG).show()
            refreshStatusAndLogs()
            return
        }

        val missing = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECEIVE_SMS) != PackageManager.PERMISSION_GRANTED) {
            missing.add(Manifest.permission.RECEIVE_SMS)
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
            missing.add(Manifest.permission.READ_SMS)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            missing.add(Manifest.permission.POST_NOTIFICATIONS)
        }

        if (missing.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, missing.toTypedArray(), REQ_PERMISSIONS)
        } else {
            startRelayServiceIfReady()
        }
    }

    private fun startRelayServiceIfReady() {
        ContextCompat.startForegroundService(this, Intent(this, RelayForegroundService::class.java))
        refreshStatusAndLogs()
        Toast.makeText(this, "AdsCenter SMS Relay imewashwa!", Toast.LENGTH_SHORT).show()
    }

    private fun sendConnectionTest() {
        val (cleanUrl, cleanSecret) = RelayConfig.saveSettings(
            this,
            etWebhookUrl.text.toString(),
            etSecretKey.text.toString(),
            cbFilterSelcom.isChecked,
            enabled = RelayConfig.isEnabled(this),
        )
        etWebhookUrl.setText(cleanUrl)
        etSecretKey.setText(cleanSecret)

        Toast.makeText(this, "Inatuma jaribio...", Toast.LENGTH_SHORT).show()
        RelayConfig.dispatchIfMatching(
            context = this,
            sender = "AdsCenter-App",
            body = "TEST PING 61251618 NEXTWAVE STORE",
            sourceTag = "TEST",
        ) { ok, detail ->
            runOnUiThread {
                refreshStatusAndLogs()
                Toast.makeText(
                    this,
                    if (ok) "Muunganisho uko sawa! ($detail)" else "Imeshindwa: $detail",
                    Toast.LENGTH_LONG,
                ).show()
            }
        }
    }

    private fun requestBatteryOptimizationIgnore() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (!pm.isIgnoringBatteryOptimizations(packageName)) {
                try {
                    val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                        data = Uri.parse("package:$packageName")
                    }
                    startActivity(intent)
                    return
                } catch (_: Exception) {
                    // Fallback to general battery optimization settings
                }
            }
        }
        try {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        } catch (_: Exception) {
            Toast.makeText(this, "Fungua Settings -> Apps -> AdsCenter SMS Relay -> Battery -> Unrestricted.", Toast.LENGTH_LONG).show()
        }
    }

    private fun isNotificationListenerEnabled(): Boolean {
        val flat = Settings.Secure.getString(contentResolver, "enabled_notification_listeners") ?: return false
        val me = ComponentName(this, SmsNotificationListener::class.java).flattenToString()
        return flat.contains(me)
    }

    private fun refreshStatusAndLogs() {
        val smsOk = ContextCompat.checkSelfPermission(this, Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED
        val notifOk = isNotificationListenerEnabled()
        val enabled = RelayConfig.isEnabled(this)

        val smsState = if (smsOk) "SMS: SAWA" else "SMS: Haijaruhusiwa"
        val notifState = if (notifOk) "Notif: SAWA" else "Notif: Bado"
        val runState = if (enabled && (smsOk || notifOk)) "INAENDELEA 24/7" else if (enabled) "INAHITAJI RUHUSA" else "IMESIMAMA"

        tvStatusBadge.text = "Hali: $runState · $smsState · $notifState"
        tvLogs.text = RelayConfig.getLogs(this)
    }

    companion object {
        private const val REQ_PERMISSIONS = 6125
    }
}
