package com.aegis.onevoice

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.viewmodel.compose.viewModel
import com.aegis.onevoice.ui.AegisAppRoot
import com.aegis.onevoice.ui.AegisViewModel
import com.aegis.onevoice.ui.theme.AegisTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val app = application as AegisApplication
        val initialModule = intent?.getStringExtra("target_module")

        setContent {
            AegisTheme {
                val vm: AegisViewModel = viewModel(
                    factory = AegisViewModel.factory(app.container, applicationContext)
                )
                AegisAppRoot(
                    viewModel = vm,
                    initialTargetModule = initialModule,
                )
            }
        }
    }
}
