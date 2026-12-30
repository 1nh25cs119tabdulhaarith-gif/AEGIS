package com.aegis.onevoice.core.compliance

import com.aegis.onevoice.core.model.DeadlineRecord
import com.aegis.onevoice.core.model.EligibilityRuleOutput
import com.aegis.onevoice.core.model.NotificationItem
import com.aegis.onevoice.core.model.OrganisationRecord
import com.aegis.onevoice.core.model.ReadinessSummary
import com.aegis.onevoice.core.model.RegulusPolicyRecord
import com.aegis.onevoice.core.model.RegulatoryUpdateItem
import com.aegis.onevoice.core.model.RiskItem
import com.aegis.onevoice.core.model.VeritasCaseRecord
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import kotlin.math.roundToInt

/**
 * Deterministic compliance intelligence engine matching web AEGIS formulas:
 * - Strict UTC date calculations (no silent timezone drift)
 * - Real-only readiness score separation (excludes demo seeds when real records exist)
 * - Cross-module SENTINEL risk register linking VERITAS + REGULUS + CHRONOS
 * - Deterministic ORACLE statutory registration rules
 */
object ComplianceEngine {

    fun todayUtcIso(): String = LocalDate.now(ZoneOffset.UTC).toString()

    fun parseStrictIsoDate(raw: String): LocalDate? {
        val trimmed = raw.trim()
        if (!Regex("""^\d{4}-\d{2}-\d{2}$""").matches(trimmed)) return null
        return runCatching { LocalDate.parse(trimmed) }.getOrNull()
    }

    fun daysUntil(dueDateIso: String, refDate: LocalDate = LocalDate.now(ZoneOffset.UTC)): Long? {
        val due = parseStrictIsoDate(dueDateIso) ?: return null
        return ChronoUnit.DAYS.between(refDate, due)
    }

    fun compileRisks(
        cases: List<VeritasCaseRecord>,
        policies: List<RegulusPolicyRecord>,
        deadlines: List<DeadlineRecord>,
        refDate: LocalDate = LocalDate.now(ZoneOffset.UTC),
    ): List<RiskItem> {
        val items = mutableListOf<RiskItem>()

        for (c in cases) {
            if (c.status == "Resolved") continue
            val isExpired = c.validityStatus == "expired"
            val sev = when {
                isExpired || c.severity == "high" -> "high"
                c.severity == "medium" -> "medium"
                else -> "low"
            }
            items += RiskItem(
                id = "risk-vrt-${c.id}",
                source = "VERITAS",
                severity = sev,
                title = "${c.caseNumber}: ${c.title}",
                summary = c.neutralFinding.ifBlank { "${c.claimValue} vs ${c.evidenceValue}" },
                escalationPath = if (c.status == "Under Review") {
                    "Awaiting authorized human reviewer approval"
                } else {
                    "Submit corroborated evidence in VERITAS for human review"
                },
                linkedEntityId = c.id,
                dataOrigin = c.dataOrigin,
            )
        }

        for (p in policies) {
            if (p.status == "Compliant") continue
            val dueDays = daysUntil(p.nextReviewDate, refDate)
            val overdue = dueDays != null && dueDays < 0
            items += RiskItem(
                id = "risk-reg-${p.id}",
                source = "REGULUS",
                severity = if (overdue || p.status == "Attention Needed") "high" else "medium",
                title = "${p.code}: ${p.title}",
                summary = p.summary.ifBlank { "Status: ${p.status} · Next review: ${p.nextReviewDate}" },
                escalationPath = "Review statutory requirements and official portal circular in REGULUS",
                linkedEntityId = p.id,
                dataOrigin = p.dataOrigin,
            )
        }

        for (d in deadlines) {
            if (d.status != "open") continue
            val delta = daysUntil(d.dueDate, refDate) ?: continue
            if (delta <= 7) {
                items += RiskItem(
                    id = "risk-chr-${d.id}",
                    source = "CHRONOS",
                    severity = if (delta < 0) "high" else "medium",
                    title = d.title,
                    summary = if (delta < 0) {
                        "Overdue by ${-delta} day(s) (due ${d.dueDate}) · ${d.authority}"
                    } else {
                        "Due in $delta day(s) (${d.dueDate}) · ${d.authority}"
                    },
                    escalationPath = "Upload proof and verify completion in CHRONOS before updating deadline",
                    linkedEntityId = d.id,
                    dataOrigin = d.dataOrigin,
                )
            }
        }

        return items.sortedBy {
            when (it.severity) {
                "high" -> 0
                "medium" -> 1
                else -> 2
            }
        }
    }

    fun computeReadiness(
        cases: List<VeritasCaseRecord>,
        policies: List<RegulusPolicyRecord>,
        deadlines: List<DeadlineRecord>,
        refDate: LocalDate = LocalDate.now(ZoneOffset.UTC),
    ): ReadinessSummary {
        val realCases = cases.filter { it.dataOrigin == "real" }
        val realPolicies = policies.filter { it.dataOrigin == "real" }
        val realDeadlines = deadlines.filter { it.dataOrigin == "real" }

        val hasReal = realCases.isNotEmpty() || realPolicies.isNotEmpty() || realDeadlines.isNotEmpty()
        val scopedCases = if (hasReal) realCases else cases
        val scopedPolicies = if (hasReal) realPolicies else policies
        val scopedDeadlines = if (hasReal) realDeadlines else deadlines
        val excludedDemo = if (hasReal) cases.count { it.dataOrigin == "demo" } else 0

        val resolvedCases = scopedCases.count { it.status == "Resolved" }
        val expiredDocs = scopedCases.count { it.validityStatus == "expired" && it.status != "Resolved" }
        val openConflicts = scopedCases.count { it.category == "location_mismatch" && it.status != "Resolved" }
        val compliantPolicies = scopedPolicies.count { it.status == "Compliant" }
        val openDeadlines = scopedDeadlines.count { it.status == "open" }
        val overdueDeadlines = scopedDeadlines.count {
            it.status == "open" && (daysUntil(it.dueDate, refDate) ?: 0L) < 0L
        }

        val caseRatio = if (scopedCases.isNotEmpty()) resolvedCases.toDouble() / scopedCases.size else 1.0
        val policyRatio = if (scopedPolicies.isNotEmpty()) compliantPolicies.toDouble() / scopedPolicies.size else 1.0
        val evidenceWithProof = scopedCases.count { it.supportingDocsCount > 0 || it.documentName.isNotBlank() }
        val evidencePct = if (scopedCases.isNotEmpty()) {
            ((evidenceWithProof.toDouble() / scopedCases.size) * 100.0).roundToInt()
        } else {
            0
        }

        val penalty = (expiredDocs * 10) + (openConflicts * 10) + (overdueDeadlines * 8)
        val rawScore = if (scopedCases.isEmpty() && scopedPolicies.isEmpty()) {
            null
        } else {
            (((caseRatio * 50.0) + (policyRatio * 35.0) + ((evidencePct / 100.0) * 15.0)) - penalty)
                .roundToInt()
                .coerceIn(0, 100)
        }

        return ReadinessSummary(
            scope = if (hasReal) "real_only" else "demo_preview",
            score = rawScore,
            excludedDemoCount = excludedDemo,
            casesTotal = scopedCases.size,
            casesResolved = resolvedCases,
            expiredDocsCount = expiredDocs,
            openConflictsCount = openConflicts,
            policiesTotal = scopedPolicies.size,
            policiesCompliant = compliantPolicies,
            overdueDeadlinesCount = overdueDeadlines,
            openDeadlinesCount = openDeadlines,
            evidenceCoveragePct = evidencePct,
            formulaNote = "Weighted: 50% resolved cases + 35% compliant policies + 15% evidence coverage − penalties (expired/mismatch/overdue).",
        )
    }

    fun generateNotifications(
        cases: List<VeritasCaseRecord>,
        deadlines: List<DeadlineRecord>,
        updates: List<RegulatoryUpdateItem>,
        alertWindowDays: Int = 14,
        refDate: LocalDate = LocalDate.now(ZoneOffset.UTC),
    ): List<NotificationItem> {
        val nowIso = todayUtcIso()
        val list = mutableListOf<NotificationItem>()

        for (d in deadlines) {
            if (d.status != "open") continue
            val delta = daysUntil(d.dueDate, refDate) ?: continue
            if (delta < 0) {
                list += NotificationItem(
                    id = "notif-overdue-${d.id}",
                    category = "overdue",
                    severity = "high",
                    title = "Overdue: ${d.title}",
                    message = "${-delta} day(s) past due (${d.dueDate}) · ${d.authority}",
                    targetModule = "chronos",
                    targetEntityId = d.id,
                    timestampIso = nowIso,
                    dataOrigin = d.dataOrigin,
                )
            } else if (delta <= alertWindowDays) {
                list += NotificationItem(
                    id = "notif-due-${d.id}",
                    category = "upcoming",
                    severity = if (delta <= 3) "high" else "medium",
                    title = "Upcoming: ${d.title}",
                    message = "Due in $delta day(s) on ${d.dueDate} · ${d.authority}",
                    targetModule = "chronos",
                    targetEntityId = d.id,
                    timestampIso = nowIso,
                    dataOrigin = d.dataOrigin,
                )
            }
        }

        for (c in cases) {
            if (c.status == "Under Review") {
                list += NotificationItem(
                    id = "notif-approval-${c.id}",
                    category = "approval",
                    severity = "medium",
                    title = "Approval Pending: ${c.caseNumber}",
                    message = "${c.title} awaits human reviewer decision.",
                    targetModule = "veritas",
                    targetEntityId = c.id,
                    timestampIso = nowIso,
                    dataOrigin = c.dataOrigin,
                )
            } else if (c.status != "Resolved" && (c.severity == "high" || c.validityStatus == "expired")) {
                list += NotificationItem(
                    id = "notif-high-${c.id}",
                    category = "high_risk",
                    severity = "high",
                    title = "High Risk: ${c.caseNumber}",
                    message = c.title,
                    targetModule = "veritas",
                    targetEntityId = c.id,
                    timestampIso = nowIso,
                    dataOrigin = c.dataOrigin,
                )
            }
        }

        for (u in updates.take(5)) {
            if (u.humanVerificationStatus == "pending_human_review") {
                list += NotificationItem(
                    id = "notif-reg-${u.id}",
                    category = "regulatory",
                    severity = "medium",
                    title = "Regulatory Update: ${u.authority}",
                    message = u.title,
                    targetModule = "regulus",
                    targetEntityId = u.id,
                    timestampIso = u.publicationDate.ifBlank { nowIso },
                    dataOrigin = u.dataOrigin,
                )
            }
        }

        return list.sortedBy {
            when (it.severity) {
                "high" -> 0
                "medium" -> 1
                else -> 2
            }
        }
    }

    /**
     * Deterministic Indian statutory eligibility rules for ORACLE (zero AI guessing).
     */
    fun evaluateOracleEligibility(org: OrganisationRecord): List<EligibilityRuleOutput> {
        val turnover = org.annualTurnoverInr
        val employees = org.employeeCount
        val gstApplicable = turnover >= 4_000_000.0 || org.exportsGoods
        val gstStatus = when {
            gstApplicable -> "applicable"
            turnover >= 2_000_000.0 -> "review"
            else -> "not_triggered"
        }

        return listOf(
            EligibilityRuleOutput(
                id = "gst",
                name = "GST Registration",
                authority = "CBIC / GST Council",
                status = gstStatus,
                reason = when {
                    org.exportsGoods -> "Inter-state/export supplies require mandatory GST registration."
                    turnover >= 4_000_000.0 -> "Annual turnover meets/exceeds ₹40 lakh goods threshold."
                    turnover >= 2_000_000.0 -> "Turnover is between ₹20L–₹40L; verify service-provider threshold."
                    else -> "Below standard threshold; voluntary registration optional."
                },
                officialPortal = "https://www.gst.gov.in/"
            ),
            EligibilityRuleOutput(
                id = "shops",
                name = "Shops & Establishments Registration",
                authority = "${org.state.ifBlank { "State" }} Labour Department",
                status = if (org.hasPhysicalPremises) "applicable" else "review",
                reason = if (org.hasPhysicalPremises) {
                    "Physical commercial premises require state-level registration."
                } else {
                    "Verify home-office/remote-entity municipal exemption rules."
                },
                officialPortal = "https://labour.gov.in/"
            ),
            EligibilityRuleOutput(
                id = "epf",
                name = "EPF (Employees' Provident Fund)",
                authority = "EPFO",
                status = when {
                    employees >= 20 -> "applicable"
                    employees >= 15 -> "review"
                    else -> "not_triggered"
                },
                reason = if (employees >= 20) {
                    "Employee headcount ($employees) meets the 20-employee statutory mandate."
                } else {
                    "Currently $employees employee(s); mandatory at 20+ employees."
                },
                officialPortal = "https://www.epfindia.gov.in/"
            ),
            EligibilityRuleOutput(
                id = "esi",
                name = "ESI (Employees' State Insurance)",
                authority = "ESIC",
                status = when {
                    employees >= 10 -> "applicable"
                    employees >= 7 -> "review"
                    else -> "not_triggered"
                },
                reason = if (employees >= 10) {
                    "Headcount ($employees) meets common 10-employee state threshold (confirm wage cap)."
                } else {
                    "Currently $employees employee(s); generally applies at 10+ employees."
                },
                officialPortal = "https://www.esic.gov.in/"
            ),
            EligibilityRuleOutput(
                id = "fssai",
                name = "FSSAI Food Business License",
                authority = "FSSAI",
                status = if (org.handlesFood) "applicable" else "not_triggered",
                reason = if (org.handlesFood) {
                    "Entity indicated food handling/distribution activities."
                } else {
                    "Not triggered unless the business handles food products."
                },
                officialPortal = "https://foscos.fssai.gov.in/"
            ),
            EligibilityRuleOutput(
                id = "iec",
                name = "IEC (Importer Exporter Code)",
                authority = "DGFT",
                status = if (org.exportsGoods) "applicable" else "not_triggered",
                reason = if (org.exportsGoods) {
                    "Required for commercial export/import operations."
                } else {
                    "Not triggered for domestic-only operations."
                },
                officialPortal = "https://www.dgft.gov.in/"
            ),
        )
    }
}
