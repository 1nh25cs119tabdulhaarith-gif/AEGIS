package com.aegis.onevoice.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.aegis.onevoice.core.model.AegisModule
import com.aegis.onevoice.ui.screens.AssistantScreen
import com.aegis.onevoice.ui.screens.DashboardScreen
import com.aegis.onevoice.ui.screens.LoginScreen
import com.aegis.onevoice.ui.screens.ModuleCatalogScreen
import com.aegis.onevoice.ui.screens.NotificationsScreen
import com.aegis.onevoice.ui.screens.ProfileSettingsScreen
import com.aegis.onevoice.ui.screens.SplashScreen
import com.aegis.onevoice.ui.screens.VaultAndDocumentsScreen
import com.aegis.onevoice.ui.screens.VoiceAssistantScreen
import com.aegis.onevoice.ui.screens.modules.ModuleWorkspaceScreen
import com.aegis.onevoice.ui.theme.AegisColors

object Routes {
    const val DASHBOARD = "dashboard"
    const val MODULES = "modules"
    const val ASSISTANT = "assistant"
    const val VOICE = "voice"
    const val VAULT = "vault"
    const val NOTIFICATIONS = "notifications"
    const val PROFILE = "profile"
    fun module(slug: String) = "module/$slug"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AegisAppRoot(
    viewModel: AegisViewModel,
    initialTargetModule: String? = null,
) {
    val state by viewModel.uiState.collectAsState()
    var splashDone by remember { mutableStateOf(false) }
    val snackbarHostState = remember { SnackbarHostState() }

    LaunchedEffect(state.toastMessage) {
        val msg = state.toastMessage ?: return@LaunchedEffect
        snackbarHostState.showSnackbar(msg)
        viewModel.clearToast()
    }

    if (!splashDone) {
        SplashScreen(onFinished = { splashDone = true })
        return
    }

    if (state.session == null) {
        LoginScreen(
            firebaseReady = state.firebaseReady,
            backendStatus = state.backendStatusText,
            onGoogleIdToken = viewModel::signInWithGoogleToken,
            onEnterPreview = viewModel::enterPreviewMode,
        )
        return
    }

    val navController: NavHostController = rememberNavController()
    val backStack by navController.currentBackStackEntryAsState()
    val currentRoute = backStack?.destination?.route ?: Routes.DASHBOARD

    LaunchedEffect(initialTargetModule) {
        if (!initialTargetModule.isNullOrBlank()) {
            navController.navigate(Routes.module(initialTargetModule))
        }
    }

    fun navigateByTarget(target: String) {
        when (target.lowercase()) {
            "overview", "dashboard" -> navController.navigate(Routes.DASHBOARD) { launchSingleTop = true }
            "vault" -> navController.navigate(Routes.VAULT) { launchSingleTop = true }
            "lexicon", "voice" -> navController.navigate(Routes.VOICE) { launchSingleTop = true }
            "notifications" -> navController.navigate(Routes.NOTIFICATIONS) { launchSingleTop = true }
            "assistant" -> navController.navigate(Routes.ASSISTANT) { launchSingleTop = true }
            else -> {
                val mod = AegisModule.fromSlug(target)
                if (mod != null) {
                    navController.navigate(Routes.module(mod.slug)) { launchSingleTop = true }
                }
            }
        }
    }

    val topLevelRoutes = setOf(Routes.DASHBOARD, Routes.MODULES, Routes.ASSISTANT, Routes.VOICE, Routes.VAULT)
    val showBack = currentRoute !in topLevelRoutes

    Scaffold(
        containerColor = AegisColors.Obsidian,
        snackbarHost = { SnackbarHost(snackbarHostState) },
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = AegisColors.Obsidian,
                    titleContentColor = AegisColors.TextPrimary,
                ),
                navigationIcon = {
                    if (showBack) {
                        IconButton(onClick = { navController.popBackStack() }) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back", tint = AegisColors.TextPrimary)
                        }
                    }
                },
                title = {
                    val label = when {
                        currentRoute.startsWith("module/") -> {
                            val slug = currentRoute.removePrefix("module/")
                            AegisModule.fromSlug(slug)?.displayName ?: "MODULE"
                        }
                        currentRoute == Routes.NOTIFICATIONS -> "ALERTS"
                        currentRoute == Routes.PROFILE -> "PROFILE & SETTINGS"
                        else -> "AEGIS"
                    }
                    Text(
                        text = label,
                        fontWeight = FontWeight.Bold,
                        fontSize = 17.sp,
                        letterSpacing = 1.6.sp,
                        fontFamily = FontFamily.Monospace,
                    )
                },
                actions = {
                    IconButton(onClick = { navController.navigate(Routes.NOTIFICATIONS) }) {
                        BadgedBox(
                            badge = {
                                if (state.unreadNotificationCount > 0) {
                                    Badge(containerColor = AegisColors.Crimson) {
                                        Text(
                                            text = if (state.unreadNotificationCount > 9) "9+" else "${state.unreadNotificationCount}",
                                            fontSize = 9.sp,
                                            color = Color.White,
                                        )
                                    }
                                }
                            }
                        ) {
                            Icon(Icons.Default.Notifications, "Notifications", tint = AegisColors.TextPrimary)
                        }
                    }
                    IconButton(onClick = { navController.navigate(Routes.PROFILE) }) {
                        Icon(Icons.Default.Person, "Profile", tint = AegisColors.TextPrimary)
                    }
                }
            )
        },
        bottomBar = {
            NavigationBar(containerColor = AegisColors.DeepNavy) {
                val navItems = listOf(
                    Triple(Routes.DASHBOARD, "Home", Icons.Default.Dashboard),
                    Triple(Routes.MODULES, "Modules", Icons.Default.GridView),
                    Triple(Routes.ASSISTANT, "AI", Icons.Default.AutoAwesome),
                    Triple(Routes.VOICE, "Voice", Icons.Default.Mic),
                    Triple(Routes.VAULT, "Vault", Icons.Default.Folder),
                )
                navItems.forEach { (route, label, icon) ->
                    NavigationBarItem(
                        selected = currentRoute == route,
                        onClick = {
                            navController.navigate(route) {
                                popUpTo(Routes.DASHBOARD) { saveState = true }
                                launchSingleTop = true
                                restoreState = true
                            }
                        },
                        icon = { Icon(icon, label, modifier = Modifier.size(20.dp)) },
                        label = { Text(label, fontSize = 10.sp) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = if (route == Routes.VOICE) AegisColors.VoiceOrange else AegisColors.ElectricBlueLight,
                            selectedTextColor = AegisColors.TextPrimary,
                            unselectedIconColor = AegisColors.TextMuted,
                            unselectedTextColor = AegisColors.TextMuted,
                            indicatorColor = AegisColors.CardElevated,
                        )
                    )
                }
            }
        }
    ) { padding ->
        NavHost(
            navController = navController,
            startDestination = Routes.DASHBOARD,
            modifier = Modifier.padding(padding),
        ) {
            composable(Routes.DASHBOARD) {
                DashboardScreen(
                    state = state,
                    onRefresh = viewModel::refreshWorkspace,
                    onSelectOrg = viewModel::selectOrganisation,
                    onOpenModule = { mod ->
                        when (mod) {
                            AegisModule.LEXICON -> navController.navigate(Routes.VOICE)
                            AegisModule.VAULT -> navController.navigate(Routes.VAULT)
                            else -> navController.navigate(Routes.module(mod.slug))
                        }
                    },
                    onOpenAssistant = { navController.navigate(Routes.ASSISTANT) },
                    onOpenVoice = { navController.navigate(Routes.VOICE) },
                    onOpenNotifications = { navController.navigate(Routes.NOTIFICATIONS) },
                )
            }
            composable(Routes.MODULES) {
                ModuleCatalogScreen(
                    onOpenModule = { mod ->
                        when (mod) {
                            AegisModule.LEXICON -> navController.navigate(Routes.VOICE)
                            AegisModule.VAULT -> navController.navigate(Routes.VAULT)
                            else -> navController.navigate(Routes.module(mod.slug))
                        }
                    }
                )
            }
            composable(Routes.ASSISTANT) {
                AssistantScreen(
                    state = state,
                    onSend = { q -> viewModel.sendAssistantMessage(q, "overview") },
                    onStop = viewModel::stopAssistantStream,
                    onToggleWebSearch = viewModel::toggleAssistantWebSearch,
                    onNavigateModule = ::navigateByTarget,
                    onSpeak = viewModel::speakTurn,
                )
            }
            composable(Routes.VOICE) {
                VoiceAssistantScreen(
                    viewModel = viewModel,
                    onNavigateTarget = ::navigateByTarget,
                )
            }
            composable(Routes.VAULT) {
                VaultAndDocumentsScreen(
                    state = state,
                    onPickDocument = viewModel::analyzeDocumentUri,
                    onCreateCameraUri = viewModel::createCameraUri,
                    onOpenVeritas = { navController.navigate(Routes.module("veritas")) },
                )
            }
            composable(Routes.NOTIFICATIONS) {
                NotificationsScreen(
                    notifications = state.notifications,
                    readIds = state.readNotifIds,
                    onMarkRead = viewModel::markNotificationRead,
                    onMarkAllRead = viewModel::markAllNotificationsRead,
                    onOpenTarget = ::navigateByTarget,
                )
            }
            composable(Routes.PROFILE) {
                ProfileSettingsScreen(
                    state = state,
                    currentApiBaseUrl = viewModel.getEffectiveApiBaseUrl(),
                    onUpdateApiBaseUrl = viewModel::updateApiBaseUrl,
                    onSyncNow = viewModel::refreshWorkspace,
                    onCheckBackend = viewModel::checkBackendHealth,
                    onSignOut = viewModel::signOut,
                )
            }
            composable("module/{slug}") { entry ->
                val slug = entry.arguments?.getString("slug").orEmpty()
                val module = AegisModule.fromSlug(slug) ?: AegisModule.REGULUS
                ModuleWorkspaceScreen(
                    module = module,
                    state = state,
                    viewModel = viewModel,
                    onOpenModule = { target -> navigateByTarget(target.slug) },
                    onOpenVault = { navController.navigate(Routes.VAULT) },
                )
            }
        }
    }
}
