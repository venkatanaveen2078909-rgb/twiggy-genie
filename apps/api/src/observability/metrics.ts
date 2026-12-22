interface MetricBucket {
  count: number;
  errors: number;
  totalDurationMs: number;
  maxDurationMs: number;
}

class MetricsRegistry {
  private readonly httpRoutes = new Map<string, MetricBucket>();
  private readonly mcpTools = new Map<string, MetricBucket>();
  private workerRuns = 0;
  private workerFailures = 0;

  recordHttp(routeKey: string, durationMs: number, statusCode: number): void {
    const bucket = this.httpRoutes.get(routeKey) ?? {
      count: 0,
      errors: 0,
      totalDurationMs: 0,
      maxDurationMs: 0,
    };
    bucket.count += 1;
    if (statusCode >= 400) bucket.errors += 1;
    bucket.totalDurationMs += durationMs;
    bucket.maxDurationMs = Math.max(bucket.maxDurationMs, durationMs);
    this.httpRoutes.set(routeKey, bucket);
  }

  recordMcpTool(toolName: string, durationMs: number, isError: boolean): void {
    const bucket = this.mcpTools.get(toolName) ?? {
      count: 0,
      errors: 0,
      totalDurationMs: 0,
      maxDurationMs: 0,
    };
    bucket.count += 1;
    if (isError) bucket.errors += 1;
    bucket.totalDurationMs += durationMs;
    bucket.maxDurationMs = Math.max(bucket.maxDurationMs, durationMs);
    this.mcpTools.set(toolName, bucket);
  }

  recordWorkerJob(success: boolean): void {
    this.workerRuns += 1;
    if (!success) this.workerFailures += 1;
  }

  snapshot() {
    const formatMap = (map: Map<string, MetricBucket>) =>
      Object.fromEntries(
        Array.from(map.entries()).map(([k, v]) => [
          k,
          {
            count: v.count,
            errors: v.errors,
            avg_duration_ms: v.count > 0 ? Math.round((v.totalDurationMs / v.count) * 100) / 100 : 0,
            max_duration_ms: Math.round(v.maxDurationMs * 100) / 100,
          },
        ])
      );

    return {
      http_routes: formatMap(this.httpRoutes),
      mcp_tools: formatMap(this.mcpTools),
      worker: {
        jobs_processed: this.workerRuns,
        job_failures: this.workerFailures,
      },
    };
  }
}

export const metrics = new MetricsRegistry();
