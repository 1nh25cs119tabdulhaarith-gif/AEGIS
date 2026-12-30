package com.aegis.onevoice.ui.screens.modules

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aegis.onevoice.core.compliance.ComplianceEngine
import com.aegis.onevoice.core.model.AegisModule
import com.aegis.onevoice.core.model.OrganisationRecord
import com.aegis.onevoice.ui.AegisUiState
import com.aegis.onevoice.ui.AegisViewModel
import com.aegis.onevoice.ui.components.AegisCard
import com.aegis.onevoice.ui.components.MetricTile
import com.aegis.onevoice.ui.components.StatusPill
import com.aegis.onevoice.ui.components.severityColor
import com.aegis.onevoice.ui.theme.AegisColors

/**
 * Dispatches each of the 12 AEGIS modules to its real, functional Jetpack Compose workspace.
 */
@Composable
fun ModuleWorkspaceScreen(
    module: AegisModule,
    state: AegisUiState,
    viewModel: AegisViewModel,
    onOpenModule: (AegisModule) -> Unit,
    onOpenVault: () -> Unit,
) {
    val accent = Color(module.accentHex)

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item {
            StatusPill("${module.number} · ${module.category}", accent)
            Spacer(Modifier.height(6.dp))
            Text("${module.displayName} — ${module.subtitle}", style = MaterialTheme.typography.headlineMedium)
            Text(module.description, style = MaterialTheme.typography.bodySmall)
        }

        when (module) {
            AegisModule.REGULUS -> {
                item {
                    var query by remember { mutableStateOf("Latest GST and Shops & Establishments compliance updates in Karnataka") }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = viewModel::runRegulusMonitor,
                            enabled = !state.moduleBusy,
                            colors = ButtonDefaults.buttonColors(containerColor = accent),
                        ) { Text("Run Live Monitor") }
                    }
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = query,
                        onValueChange = { query = it },
                        label = { Text("Grounded regulatory question") },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                    )
                    Spacer(Modifier.height(8.dp))
                    OutlinedButton(
                        onClick = { viewModel.runRegulusResearch(query, state.activeOrganisation?.state ?: "Karnataka", "General Commercial") },
                        enabled = !state.moduleBusy,
                    ) { Text("Search Official Sources") }
                }
                if (state.moduleBusy) item { CircularProgressIndicator() }
                state.monitorResult?.let { mon ->
                    item {
                        AegisCard(borderColor = AegisColors.Emerald.copy(alpha = 0.5f)) {
                            Text("LIVE FEED RESULT (${mon.updates.size} items)", style = MaterialTheme.typography.labelMedium, color = AegisColors.Emerald)
                            Text(mon.scanNotes, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    items(mon.updates) { u ->
                        AegisCard {
                            StatusPill(u.authority, AegisColors.ElectricBlueLight)
                            Spacer(Modifier.height(6.dp))
                            Text(u.title, style = MaterialTheme.typography.titleMedium)
                            Text(u.summary, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
                state.researchResult?.let { r ->
                    item {
                        AegisCard {
                            Text("RESEARCH SUMMARY", style = MaterialTheme.typography.labelMedium, color = AegisColors.ElectricBlueLight)
                            Spacer(Modifier.height(6.dp))
                            Text(r.summaryMarkdown, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
                item { Text("TRACKED POLICIES (${state.snapshot.policies.size})", style = MaterialTheme.typography.labelMedium) }
                items(state.snapshot.policies) { p ->
                    AegisCard(borderColor = severityColor(p.status).copy(alpha = 0.4f)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(p.code, fontFamily = FontFamily.Monospace, color = AegisColors.ElectricBlueLight, fontSize = 12.sp)
                            StatusPill(p.status, severityColor(p.status))
                        }
                        Spacer(Modifier.height(4.dp))
                        Text(p.title, style = MaterialTheme.typography.titleMedium)
                        Text(p.summary, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }

            AegisModule.VERITAS -> {
                item {
                    OutlinedButton(onClick = onOpenVault) { Text("Upload / Scan Evidence in VAULT") }
                }
                items(state.snapshot.cases, key = { it.id }) { c ->
                    AegisCard(borderColor = severityColor(c.severity).copy(alpha = 0.45f)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            StatusPill("${c.caseNumber} · ${c.status}", severityColor(c.status))
                            StatusPill(c.dataOrigin, if (c.dataOrigin == "real") AegisColors.Emerald else AegisColors.Amber)
                        }
                        Spacer(Modifier.height(6.dp))
                        Text(c.title, style = MaterialTheme.typography.titleMedium)
                        if (c.claimValue.isNotBlank() || c.evidenceValue.isNotBlank()) {
                            Spacer(Modifier.height(4.dp))
                            Text("Claim: ${c.claimValue} (${c.claimSource})", style = MaterialTheme.typography.bodySmall)
                            Text("Evidence: ${c.evidenceValue} (${c.evidenceSource})", style = MaterialTheme.typography.bodySmall)
                        }
                        if (c.neutralFinding.isNotBlank()) {
                            Spacer(Modifier.height(6.dp))
                            Text(c.neutralFinding, style = MaterialTheme.typography.bodySmall)
                        }
                        if (state.session?.isPlatformAdmin == true && c.status == "Under Review" && c.dataOrigin == "real") {
                            Spacer(Modifier.height(10.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(
                                    onClick = { viewModel.reviewVeritasCase(c, "Resolved") },
                                    colors = ButtonDefaults.buttonColors(containerColor = AegisColors.Emerald),
                                ) { Text("Approve") }
                                OutlinedButton(onClick = { viewModel.reviewVeritasCase(c, "Needs More Evidence") }) {
                                    Text("Request Proof")
                                }
                                OutlinedButton(onClick = { viewModel.reviewVeritasCase(c, "Rejected") }) {
                                    Text("Reject", color = AegisColors.Crimson)
                                }
                            }
                        } else if (c.status == "Under Review") {
                            Spacer(Modifier.height(6.dp))
                            Text(
                                "Preserved pending human approval by authorized reviewer.",
                                fontSize = 11.sp,
                                color = AegisColors.Amber,
                            )
                        }
                    }
                }
            }

            AegisModule.SCRIBE -> {
                item {
                    var draftType by remember { mutableStateOf("GST Additional Place of Business Cover Letter") }
                    var entity by remember { mutableStateOf(state.activeOrganisation?.name ?: "") }
                    var notes by remember { mutableStateOf("") }
                    OutlinedTextField(value = draftType, onValueChange = { draftType = it }, label = { Text("Draft Type") }, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(value = entity, onValueChange = { entity = it }, label = { Text("Entity Name") }, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(value = notes, onValueChange = { notes = it }, label = { Text("Verified facts & notes") }, modifier = Modifier.fillMaxWidth(), minLines = 3)
                    Spacer(Modifier.height(10.dp))
                    Button(
                        onClick = { viewModel.generateScribeDraft(draftType, entity, state.activeOrganisation?.state ?: "Karnataka", notes) },
                        enabled = !state.moduleBusy,
                        colors = ButtonDefaults.buttonColors(containerColor = accent),
                    ) { Text("Generate Draft") }
                }
                if (state.moduleBusy) item { CircularProgressIndicator() }
                state.scribeResult?.let { draft ->
                    item {
                        AegisCard {
                            Text(draft.draftType, style = MaterialTheme.typography.titleMedium)
                            Spacer(Modifier.height(6.dp))
                            Text(draft.draftMarkdown, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }

            AegisModule.ATLAS -> {
                item {
                    var primary by remember { mutableStateOf("Karnataka") }
                    var target by remember { mutableStateOf("Maharashtra") }
                    var industry by remember { mutableStateOf("SaaS & Commercial") }
                    OutlinedTextField(value = primary, onValueChange = { primary = it }, label = { Text("Primary State") }, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(value = target, onValueChange = { target = it }, label = { Text("Target Expansion State") }, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(value = industry, onValueChange = { industry = it }, label = { Text("Industry") }, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(10.dp))
                    Button(
                        onClick = { viewModel.compareStates(primary, target, industry) },
                        enabled = !state.moduleBusy,
                        colors = ButtonDefaults.buttonColors(containerColor = accent),
                    ) { Text("Compare States") }
                }
                if (state.moduleBusy) item { CircularProgressIndicator() }
                state.atlasResult?.let { res ->
                    item {
                        AegisCard {
                            Text("${res.primaryState} vs ${res.targetState}", style = MaterialTheme.typography.titleMedium)
                            Spacer(Modifier.height(6.dp))
                            Text(res.summaryMarkdown, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }

            AegisModule.CHRONOS -> {
                item {
                    var title by remember { mutableStateOf("") }
                    var authority by remember { mutableStateOf("") }
                    var dueDate by remember { mutableStateOf("2027-01-31") }
                    AegisCard {
                        Text("SCHEDULE DEADLINE (UTC / ISO)", style = MaterialTheme.typography.labelMedium)
                        Spacer(Modifier.height(6.dp))
                        OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("Title") }, modifier = Modifier.fillMaxWidth())
                        Spacer(Modifier.height(6.dp))
                        OutlinedTextField(value = authority, onValueChange = { authority = it }, label = { Text("Authority") }, modifier = Modifier.fillMaxWidth())
                        Spacer(Modifier.height(6.dp))
                        OutlinedTextField(value = dueDate, onValueChange = { dueDate = it }, label = { Text("Due Date (YYYY-MM-DD)") }, modifier = Modifier.fillMaxWidth())
                        Spacer(Modifier.height(8.dp))
                        Button(
                            onClick = {
                                viewModel.addDeadline(title, authority, state.activeOrganisation?.jurisdiction ?: "India", dueDate)
                                title = ""
                            },
                            enabled = title.length >= 3 && authority.length >= 2,
                            colors = ButtonDefaults.buttonColors(containerColor = accent),
                        ) { Text("Save / Queue Deadline") }
                    }
                }
                items(state.snapshot.deadlines) { dl ->
                    val delta = ComplianceEngine.daysUntil(dl.dueDate) ?: 0L
                    AegisCard(borderColor = (if (delta < 0) AegisColors.Crimson else AegisColors.Border).copy(alpha = 0.6f)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            StatusPill(if (delta < 0) "${-delta}d overdue" else "${delta}d left", if (delta < 0) AegisColors.Crimson else AegisColors.ElectricBlueLight)
                            StatusPill(dl.dataOrigin, if (dl.dataOrigin == "real") AegisColors.Emerald else AegisColors.Amber)
                        }
                        Spacer(Modifier.height(6.dp))
                        Text(dl.title, style = MaterialTheme.typography.titleMedium)
                        Text("${dl.authority} · ${dl.dueDate} · ${dl.status}", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }

            AegisModule.SENTINEL -> {
                items(state.risks) { r ->
                    AegisCard(borderColor = severityColor(r.severity).copy(alpha = 0.5f)) {
                        StatusPill("${r.source} · ${r.severity}", severityColor(r.severity))
                        Spacer(Modifier.height(6.dp))
                        Text(r.title, style = MaterialTheme.typography.titleMedium)
                        Text(r.summary, style = MaterialTheme.typography.bodySmall)
                        Spacer(Modifier.height(4.dp))
                        Text("Escalation: ${r.escalationPath}", fontSize = 11.sp, color = AegisColors.ElectricBlueLight)
                    }
                }
            }

            AegisModule.ORACLE -> {
                val org = state.activeOrganisation ?: OrganisationRecord(
                    id = "default", name = "Default Profile", jurisdiction = "India (Karnataka)",
                    industry = "General Commercial", state = "Karnataka", annualTurnoverInr = 5_000_000.0, employeeCount = 12
                )
                val rules = ComplianceEngine.evaluateOracleEligibility(org)
                item {
                    AegisCard {
                        Text("Evaluated against: ${org.name}", style = MaterialTheme.typography.titleMedium)
                        Text("Turnover: ₹${(org.annualTurnoverInr / 100_000).toInt()}L · Employees: ${org.employeeCount}", style = MaterialTheme.typography.bodySmall)
                    }
                }
                items(rules) { rule ->
                    AegisCard(borderColor = severityColor(rule.status).copy(alpha = 0.45f)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(rule.name, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                            StatusPill(rule.status.replace("_", " "), severityColor(rule.status))
                        }
                        Text(rule.authority, style = MaterialTheme.typography.labelMedium)
                        Spacer(Modifier.height(4.dp))
                        Text(rule.reason, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }

            AegisModule.NEXUS -> {
                item {
                    AegisCard {
                        Text("CROSS-MODULE WORKFLOW PIPELINE", style = MaterialTheme.typography.labelMedium, color = accent)
                        Spacer(Modifier.height(8.dp))
                        listOf(
                            "1. GENESIS → Onboard business profile" to AegisModule.GENESIS,
                            "2. ORACLE → Deterministic registration check" to AegisModule.ORACLE,
                            "3. REGULUS → Live circular & policy monitoring" to AegisModule.REGULUS,
                            "4. VERITAS → Evidence contradiction verification" to AegisModule.VERITAS,
                            "5. SCRIBE → Draft required filings" to AegisModule.SCRIBE,
                            "6. CHRONOS → Schedule verified deadlines" to AegisModule.CHRONOS,
                        ).forEach { (label, target) ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(label, style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
                                OutlinedButton(onClick = { onOpenModule(target) }) { Text("Open", fontSize = 11.sp) }
                            }
                            Spacer(Modifier.height(6.dp))
                        }
                    }
                }
            }

            AegisModule.PRISM -> {
                val r = state.readiness
                item {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        MetricTile("Readiness", r?.score?.let { "$it%" } ?: "—", AegisColors.Emerald, modifier = Modifier.weight(1f))
                        MetricTile("Coverage", "${r?.evidenceCoveragePct ?: 0}%", AegisColors.ElectricBlueLight, modifier = Modifier.weight(1f))
                    }
                }
                item {
                    AegisCard {
                        Text("FORMULA & SCOPE: ${r?.scope?.uppercase() ?: "NONE"}", style = MaterialTheme.typography.labelMedium)
                        Spacer(Modifier.height(6.dp))
                        Text(r?.formulaNote.orEmpty(), style = MaterialTheme.typography.bodySmall)
                        Spacer(Modifier.height(6.dp))
                        Text("Resolved cases: ${r?.casesResolved}/${r?.casesTotal}", style = MaterialTheme.typography.bodySmall)
                        Text("Expired docs: ${r?.expiredDocsCount} · Conflicts: ${r?.openConflictsCount}", style = MaterialTheme.typography.bodySmall)
                        Text("Overdue deadlines: ${r?.overdueDeadlinesCount}", style = MaterialTheme.typography.bodySmall)
                        Text("Excluded demo records: ${r?.excludedDemoCount}", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }

            AegisModule.GENESIS -> {
                item {
                    var description by remember { mutableStateOf("") }
                    OutlinedTextField(
                        value = description,
                        onValueChange = { description = it },
                        label = { Text("Describe your business (English or Indian language)") },
                        modifier = Modifier.fillMaxWidth(),
                        minLines = 3,
                    )
                    Spacer(Modifier.height(8.dp))
                    Button(
                        onClick = { viewModel.extractGenesisProfile(description) },
                        enabled = description.length >= 10 && !state.moduleBusy,
                        colors = ButtonDefaults.buttonColors(containerColor = accent),
                    ) { Text("Extract Profile with AI") }
                }
                if (state.moduleBusy) item { CircularProgressIndicator() }
                state.genesisResult?.let { g ->
                    item {
                        AegisCard(borderColor = AegisColors.Emerald.copy(alpha = 0.5f)) {
                            Text("Extracted: ${g.name.ifBlank { "Unnamed" }}", style = MaterialTheme.typography.titleMedium)
                            Text("State: ${g.state} · Industry: ${g.industry}", style = MaterialTheme.typography.bodySmall)
                            Text("Employees: ${g.employeeCount ?: "—"} · Turnover: ${g.annualTurnoverInr ?: "—"}", style = MaterialTheme.typography.bodySmall)
                            if (g.missingFields.isNotEmpty()) {
                                Text("Missing: ${g.missingFields.joinToString(", ")}", color = AegisColors.Amber, fontSize = 11.sp)
                            }
                            Spacer(Modifier.height(8.dp))
                            Button(onClick = {
                                viewModel.saveOrganisation(
                                    OrganisationRecord(
                                        id = "",
                                        name = g.name.ifBlank { "New Organisation" },
                                        jurisdiction = g.jurisdiction.ifBlank { "India (${g.state})" },
                                        industry = g.industry.ifBlank { "General Commercial" },
                                        state = g.state,
                                        entityType = g.entityType,
                                        annualTurnoverInr = g.annualTurnoverInr ?: 0.0,
                                        employeeCount = g.employeeCount ?: 0,
                                        exportsGoods = g.exportsGoods ?: false,
                                        handlesFood = g.handlesFood ?: false,
                                        hasPhysicalPremises = g.hasPhysicalPremises ?: true,
                                    )
                                )
                            }) { Text("Save Organisation") }
                        }
                    }
                }
            }

            AegisModule.LEXICON, AegisModule.VAULT -> {
                item {
                    AegisCard {
                        Text("Open the dedicated ${module.displayName} screen from the bottom navigation bar.")
                    }
                }
            }
        }
    }
}
