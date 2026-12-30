package com.aegis.onevoice

import com.aegis.onevoice.core.compliance.ComplianceEngine
import com.aegis.onevoice.core.model.DeadlineRecord
import com.aegis.onevoice.core.model.OrganisationRecord
import com.aegis.onevoice.core.model.RegulusPolicyRecord
import com.aegis.onevoice.core.model.RegulatoryUpdateItem
import com.aegis.onevoice.core.model.VeritasCaseRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

class ComplianceEngineTest {

    private val refDate = LocalDate.of(2026, 12, 28)

    private fun sampleCase(
        id: String,
        status: String = "Pending",
        origin: String = "real",
        category: String = "location_mismatch",
        validity: String = "not_applicable",
        severity: String = "high",
        docName: String = "lease.pdf",
    ) = VeritasCaseRecord(
        id = id,
        caseNumber = "VRT-2026-$id",
        title = "Case $id",
        category = category,
        dataOrigin = origin,
        severity = severity,
        status = status,
        entityName = "Acme Pvt Ltd",
        validityStatus = validity,
        documentName = docName,
    )

    private fun samplePolicy(
        id: String,
        status: String = "Compliant",
        origin: String = "real",
        nextReviewDate: String = "2027-03-01",
    ) = RegulusPolicyRecord(
        id = id,
        code = "REG-IN-$id",
        title = "Policy $id",
        jurisdiction = "India",
        status = status,
        nextReviewDate = nextReviewDate,
        dataOrigin = origin,
    )

    private fun sampleDeadline(
        id: String,
        dueDate: String,
        status: String = "open",
        origin: String = "real",
    ) = DeadlineRecord(
        id = id,
        title = "Filing $id",
        authority = "MCA",
        jurisdiction = "India",
        dueDate = dueDate,
        status = status,
        dataOrigin = origin,
    )

    @Test
    fun parsesStrictUtcIsoDatesAndComputesExactDeltas() {
        assertEquals(LocalDate.of(2026, 12, 26), ComplianceEngine.parseStrictIsoDate("2026-12-26"))
        assertNull(ComplianceEngine.parseStrictIsoDate("26-12-2026"))
        assertNull(ComplianceEngine.parseStrictIsoDate("2026-12-26T00:00:00Z"))
        assertEquals(-2L, ComplianceEngine.daysUntil("2026-12-26", refDate))
        assertEquals(0L, ComplianceEngine.daysUntil("2026-12-28", refDate))
        assertEquals(5L, ComplianceEngine.daysUntil("2027-01-02", refDate))
    }

    @Test
    fun compileRisksSkipsResolvedCompliantCompletedAndOrdersBySeverity() {
        val risks = ComplianceEngine.compileRisks(
            cases = listOf(
                sampleCase("01", status = "Resolved"),
                sampleCase("02", status = "Under Review", severity = "medium"),
                sampleCase("03", status = "Pending", validity = "expired", severity = "low"),
            ),
            policies = listOf(
                samplePolicy("100", status = "Compliant"),
                samplePolicy("101", status = "Attention Needed", nextReviewDate = "2026-12-20"),
            ),
            deadlines = listOf(
                sampleDeadline("d1", dueDate = "2026-12-26", status = "open"),
                sampleDeadline("d2", dueDate = "2026-12-26", status = "completed"),
                sampleDeadline("d3", dueDate = "2027-02-01", status = "open"),
            ),
            refDate = refDate,
        )

        assertEquals(4, risks.size)
        assertEquals("high", risks[0].severity)
        assertEquals("high", risks[1].severity)
        assertEquals("high", risks[2].severity)
        assertEquals("medium", risks[3].severity)
        assertTrue(risks.any { it.source == "VERITAS" && it.linkedEntityId == "03" })
        assertTrue(risks.any { it.source == "REGULUS" && it.linkedEntityId == "101" })
        assertTrue(risks.any { it.source == "CHRONOS" && it.linkedEntityId == "d1" })
    }

    @Test
    fun computeReadinessExcludesDemoRecordsWhenRealRecordsExist() {
        val summary = ComplianceEngine.computeReadiness(
            cases = listOf(
                sampleCase("r1", status = "Resolved", origin = "real", docName = "proof.pdf"),
                sampleCase("d1", status = "Pending", origin = "demo", validity = "expired"),
            ),
            policies = listOf(
                samplePolicy("p1", status = "Compliant", origin = "real"),
            ),
            deadlines = listOf(
                sampleDeadline("dl1", dueDate = "2027-01-20", origin = "real"),
            ),
            refDate = refDate,
        )

        assertEquals("real_only", summary.scope)
        assertEquals(1, summary.excludedDemoCount)
        assertEquals(100, summary.score)
        assertEquals(0, summary.expiredDocsCount)
        assertEquals(0, summary.overdueDeadlinesCount)
    }

    @Test
    fun computeReadinessAppliesPenaltiesForExpiredMismatchAndOverdue() {
        val summary = ComplianceEngine.computeReadiness(
            cases = listOf(
                sampleCase("1", status = "Pending", category = "location_mismatch", validity = "not_applicable"),
                sampleCase("2", status = "Pending", category = "expired_document", validity = "expired"),
            ),
            policies = listOf(samplePolicy("p1", status = "Attention Needed")),
            deadlines = listOf(sampleDeadline("d1", dueDate = "2026-12-26")),
            refDate = refDate,
        )

        // Base = 0*50 + 0*35 + 100%*15 = 15; penalty = 10 + 10 + 8 = 28 -> clamped to 0
        assertEquals(0, summary.score)
        assertEquals(1, summary.expiredDocsCount)
        assertEquals(1, summary.openConflictsCount)
        assertEquals(1, summary.overdueDeadlinesCount)
    }

    @Test
    fun computeReadinessReturnsNullScoreWhenNoCasesOrPolicies() {
        val summary = ComplianceEngine.computeReadiness(emptyList(), emptyList(), emptyList(), refDate)
        assertEquals("demo_preview", summary.scope)
        assertNull(summary.score)
    }

    @Test
    fun generateNotificationsFlagsOverdueUpcomingApprovalHighRiskAndRegulatory() {
        val items = ComplianceEngine.generateNotifications(
            cases = listOf(
                sampleCase("u1", status = "Under Review", severity = "medium"),
                sampleCase("h1", status = "Pending", validity = "expired"),
            ),
            deadlines = listOf(
                sampleDeadline("od", dueDate = "2026-12-26"),
                sampleDeadline("up", dueDate = "2027-01-05"),
            ),
            updates = listOf(
                RegulatoryUpdateItem(
                    id = "reg1",
                    title = "RBI Master Direction",
                    authority = "RBI",
                    jurisdiction = "India",
                    changeType = "Circular",
                    publicationDate = "2026-12-27",
                    summary = "Updated KYC rule",
                    humanVerificationStatus = "pending_human_review",
                )
            ),
            alertWindowDays = 14,
            refDate = refDate,
        )

        assertEquals(5, items.size)
        assertTrue(items.any { it.category == "overdue" && it.severity == "high" })
        assertTrue(items.any { it.category == "upcoming" && it.severity == "medium" })
        assertTrue(items.any { it.category == "approval" })
        assertTrue(items.any { it.category == "high_risk" })
        assertTrue(items.any { it.category == "regulatory" })
    }

    @Test
    fun evaluateOracleEligibilityAppliesDeterministicStatutoryThresholds() {
        val org = OrganisationRecord(
            id = "org-1",
            name = "Apex Foods Exports",
            jurisdiction = "India",
            industry = "Food Manufacturing",
            state = "Karnataka",
            annualTurnoverInr = 5_000_000.0,
            employeeCount = 22,
            exportsGoods = true,
            handlesFood = true,
            hasPhysicalPremises = true,
        )
        val rules = ComplianceEngine.evaluateOracleEligibility(org).associateBy { it.id }

        assertEquals("applicable", rules["gst"]?.status)
        assertEquals("applicable", rules["shops"]?.status)
        assertEquals("applicable", rules["epf"]?.status)
        assertEquals("applicable", rules["esi"]?.status)
        assertEquals("applicable", rules["fssai"]?.status)
        assertEquals("applicable", rules["iec"]?.status)

        val smallOrg = org.copy(
            annualTurnoverInr = 1_000_000.0,
            employeeCount = 4,
            exportsGoods = false,
            handlesFood = false,
            hasPhysicalPremises = false,
        )
        val smallRules = ComplianceEngine.evaluateOracleEligibility(smallOrg).associateBy { it.id }
        assertEquals("not_triggered", smallRules["gst"]?.status)
        assertEquals("review", smallRules["shops"]?.status)
        assertEquals("not_triggered", smallRules["epf"]?.status)
        assertEquals("not_triggered", smallRules["esi"]?.status)
        assertEquals("not_triggered", smallRules["fssai"]?.status)
        assertEquals("not_triggered", smallRules["iec"]?.status)
    }
}
