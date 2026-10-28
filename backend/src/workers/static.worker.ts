import { Worker } from "bullmq";
import type { Prisma } from "@prisma/client";
import { redisConnection } from "@infra/redis/connection";
import { prisma } from "@infra/database/prisma";
import { dynamicAnalysisQueue } from "@queues/dynamic.queue";
import type { AnalysisJobData } from "@queues/analysis-job.types";
import { acquireRepository } from "@infra/sandbox/repo-acquisition";
import { registerWorkspaceCleanupOnExhaustion } from "@infra/sandbox/workspace-cleanup";
import { detectRepoProfile } from "@infra/sandbox/monorepo-detector";
import { repoDir } from "@infra/sandbox/workspace-paths";
import { sampleRepository } from "@infra/sampling/repo-sampler";
import { languageForPath, type SampledFile } from "@infra/signals/sample-parser";
import { runStaticAnalysis, type StaticFinding } from "@infra/static-analysis/eslint-analyzer";
import { detectSecrets } from "@infra/signals/security-signals";
import { computeDocumentationCoverage } from "@infra/signals/documentation-signals";
import { computeMaintainabilitySignal } from "@infra/signals/maintainability-signals";
import { computeArchitectureSignal } from "@infra/signals/architecture-signals";
import { computeCyclomaticComplexity } from "@infra/signals/complexity-signals";
import { computeTestingSignal } from "@infra/signals/testing-signals";
import { computeReliabilitySignal } from "@infra/signals/reliability-signals";
import { scanOwaspPatterns, type OwaspFinding } from "@infra/security/owasp-patterns";
import { apiHazardPenalty, scanApiHazards } from "@infra/security/api-hazards";
import type { DependencyVulnerabilityResult } from "@infra/security/osv-client";
import { checkRepoWideDependencyVulnerabilities, analyzeRepoWideDependencyGraph } from "@infra/sampling/repo-wide-scan";
import { markAnalysisFailed, NoAnalysableSourceError } from "@modules/analysis/analysis-failure";
import { releaseWorkspace } from "@infra/sandbox/workspace-cleanup";
import { ANALYSIS_VERSION, SAMPLING_VERSION } from "@shared/pipeline-versions";

interface FindingWithFile extends StaticFinding {
  file: string;
}

function severityBucket(severity: string): "critical" | "high" | "medium" {
  const s = severity.toUpperCase();
  if (s.includes("CRIT")) return "critical";
  if (s.includes("HIGH")) return "high";
  return "medium";
}

interface RepoWideSignals {
  dependencyVulnerabilities: DependencyVulnerabilityResult[];
  repoWideCircularDependencyCount: number;
  repoWideAvgCoupling: number;
}

async function analyzeSample(files: SampledFile[], repoWide: RepoWideSignals) {
  const eslintFindings: FindingWithFile[] = [];
  let totalLoc = 0;

  for (const file of files) {
    const language = languageForPath(file.path);
    totalLoc += file.content.split("\n").length;
    if (!language) continue;
    const result = runStaticAnalysis(file.content, language);
    for (const finding of result.findings) eslintFindings.push({ ...finding, file: file.path });
  }

  const loc100 = Math.max(totalLoc / 100, 1);
  const errorCount = eslintFindings.filter((f) => f.severity === "error").length;
  const warningCount = eslintFindings.filter((f) => f.severity === "warning").length;

  const secrets = detectSecrets(files);
  const owaspFindings: OwaspFinding[] = scanOwaspPatterns(files);
  const apiHazards = scanApiHazards(files);
  const documentation = computeDocumentationCoverage(files);
  const maintainability = computeMaintainabilitySignal(files);
  const architecture = computeArchitectureSignal(files);
  const performance = computeCyclomaticComplexity(files);
  const testing = computeTestingSignal(files);
  const reliability = computeReliabilitySignal(files);

  const { dependencyVulnerabilities } = repoWide;
  const severityCounts = { critical: 0, high: 0, medium: 0 };
  for (const dep of dependencyVulnerabilities) {
    for (const vuln of dep.vulnerabilities) severityCounts[severityBucket(vuln.severity)] += 1;
  }

  return {
    eslintFindings,
    secrets,
    owaspFindings,
    apiHazards,
    dependencyVulnerabilities,
    metrics: [
      { name: "eslintErrorDensity", value: errorCount / loc100 },
      { name: "eslintWarningDensity", value: warningCount / loc100 },
      { name: "duplicationPercent", value: maintainability.duplicationPercent },
      { name: "avgFunctionLength", value: maintainability.avgFunctionLength },
      { name: "docCoveragePercent", value: documentation.coveragePercent },
      { name: "avgAfferentCoupling", value: architecture.avgAfferentCoupling },
      { name: "avgEfferentCoupling", value: architecture.avgEfferentCoupling },
      { name: "godClassCandidates", value: architecture.godClassCandidates },
      { name: "circularDependencyCount", value: architecture.circularDependencyCount },
      { name: "avgCyclomaticComplexity", value: performance.avgCyclomaticComplexity },
      { name: "functionsOverThreshold", value: performance.functionsOverThreshold },
      { name: "testToCodeRatio", value: testing.testToCodeRatio },
      { name: "errorHandlingCoveragePercent", value: reliability.errorHandlingCoveragePercent },
      { name: "loggingCoveragePercent", value: reliability.loggingCoveragePercent },
      { name: "secretsFound", value: secrets.length },
      { name: "owaspFindingsCount", value: owaspFindings.length },
      { name: "apiHazardPenalty", value: apiHazardPenalty(apiHazards) },
      { name: "dependencyVulnCriticalCount", value: severityCounts.critical },
      { name: "dependencyVulnHighCount", value: severityCounts.high },
      { name: "dependencyVulnMediumCount", value: severityCounts.medium },
      // Repo-wide (spec §15.2), alongside - not replacing - the sample-scoped
      // circularDependencyCount/coupling above.
      { name: "repoWideCircularDependencyCount", value: repoWide.repoWideCircularDependencyCount },
      { name: "repoWideAvgCoupling", value: repoWide.repoWideAvgCoupling },
    ],
  };
}

export const staticWorker = new Worker<AnalysisJobData>(
  "ecqs-static-analysis",
  async (job) => {
    const { submissionId, analysisId } = job.data;

    await prisma.analysis.update({ where: { id: analysisId }, data: { status: "PROCESSING" } });

    const submission = await prisma.submission.findUnique({ where: { id: submissionId } });
    if (!submission) throw new Error(`Submission ${submissionId} not found`);

    let payload: Prisma.InputJsonValue;
    let repositoryCommit: string | undefined;
    let coverage: Prisma.InputJsonValue | undefined;

    try {
      const { commitSha } = await acquireRepository({ analysisId, sourceUrl: submission.sourceUrl });
      repositoryCommit = commitSha;
      const repoRoot = repoDir(analysisId);
      const profile = await detectRepoProfile(repoRoot);
      const monorepoProjectPaths = profile.isMonorepo ? profile.projects.map((p) => p.path).filter((p) => p !== ".") : undefined;

      const sampled = await sampleRepository({ repoRoot, commitSha, monorepoProjectPaths });
      const { files } = sampled;
      coverage = sampled.coverage as unknown as Prisma.InputJsonValue;

      if (files.length === 0) {
        throw new NoAnalysableSourceError();
      } else {
        // Dependency CVE checks and the dependency graph both run repo-wide
        // (spec §15.1/§15.2) - independent of which 40 files got sampled.
        const [dependencyVulnerabilities, repoWideGraph] = await Promise.all([
          checkRepoWideDependencyVulnerabilities(repoRoot, monorepoProjectPaths),
          analyzeRepoWideDependencyGraph(repoRoot, monorepoProjectPaths),
        ]);
        const analysis = await analyzeSample(files, { dependencyVulnerabilities, ...repoWideGraph });

        payload = {
          findings: analysis.eslintFindings,
          security: {
            owaspFindings: analysis.owaspFindings,
            secrets: analysis.secrets,
            apiHazards: analysis.apiHazards,
            dependencyVulnerabilities: analysis.dependencyVulnerabilities,
          },
          signals: Object.fromEntries(analysis.metrics.map((m) => [m.name, m.value])),
          repositoryCommit,
          coverage,
          repoProfile: profile,
        } as unknown as Prisma.InputJsonValue;

        await prisma.metric.createMany({
          data: analysis.metrics.map((m) => ({ analysisId, name: m.name, value: m.value })),
        });
      }
    } catch (err) {
      // Nothing later in the pipeline can work without the repository: end the analysis with a reason the user can read.
      console.error(`Static analysis failed for ${analysisId}`, err);
      await markAnalysisFailed(analysisId, err);
      await releaseWorkspace(analysisId);
      return { jobId: job.id, status: "failed" };
    }

    await prisma.analysisResult.create({
      data: { analysisId, kind: "static", payload },
    });

    await prisma.analysis.update({
      where: { id: analysisId },
      data: { repositoryCommit, coverage, analysisVersion: ANALYSIS_VERSION, samplingVersion: SAMPLING_VERSION },
    });

    await dynamicAnalysisQueue.add("analyze", { submissionId, analysisId, repositoryCommit }, { jobId: analysisId });

    return { jobId: job.id, status: "processed" };
  },
  { connection: redisConnection, concurrency: 5 }
);

registerWorkspaceCleanupOnExhaustion(staticWorker);
