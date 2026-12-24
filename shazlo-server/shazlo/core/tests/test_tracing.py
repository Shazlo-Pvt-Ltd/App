"""What a request looks like in the traces, set up the way gunicorn does it. In a process of its
own: instrumenting changes the libraries for the whole process."""

import json
import os
import subprocess
import sys
import textwrap

SCRIPT = textwrap.dedent(
    """
    import asyncio, json
    from opentelemetry.sdk.metrics.export import InMemoryMetricReader
    from opentelemetry.sdk.trace.export import SimpleSpanProcessor
    from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
    import opentelemetry.sdk.metrics.export as metric_export
    import opentelemetry.sdk.trace.export as trace_export

    spans, metrics = InMemorySpanExporter(), InMemoryMetricReader()
    trace_export.BatchSpanProcessor = lambda _: SimpleSpanProcessor(spans)
    metric_export.PeriodicExportingMetricReader = lambda _: metrics

    from django.conf import settings
    settings._setup()
    settings.OTEL_ENABLED, settings.ALLOWED_HOSTS = True, ["testserver"]
    from shazlo.core.observability import setup
    setup("shazlo-web")

    from config.asgi import application
    from django.test import AsyncClient

    async def ask():
        client = AsyncClient()
        body = json.dumps({"query": "query ServerVersion { serverVersion }"})
        made_up = [f"/made-up-{n}" for n in range(5)] + [f"/admin/made-up-{n}/" for n in range(5)]
        for path in ("/readyz", *made_up):
            await client.get(path)
        return (await client.post("/graphql", body, content_type="application/json")).status_code

    assert asyncio.run(ask()) == 200
    found = [
        metric
        for resource in metrics.get_metrics_data().resource_metrics
        for scope in resource.scope_metrics
        for metric in scope.metrics
    ]
    print("RESULT" + json.dumps({
        "requests": [s.name for s in spans.get_finished_spans() if s.kind.name == "SERVER"],
        "orphans": [s.name for s in spans.get_finished_spans()
                    if s.parent is None and s.kind.name != "SERVER"],
        "metrics": [metric.name for metric in found],
        "labels": [dict(point.attributes) for metric in found
                   if metric.name.startswith("http.server") for point in metric.data.data_points],
    }))
    """
)


def test_each_web_request_is_one_trace_named_after_its_operation() -> None:
    run = subprocess.run(  # noqa: S603 - our own script
        [sys.executable, "-c", SCRIPT],
        capture_output=True,
        text=True,
        timeout=60,
        env={**os.environ, "OTEL_EXPORTER_OTLP_ENDPOINT": "http://127.0.0.1:9"},
    )
    assert run.returncode == 0, run.stderr[-2000:]
    (line,) = [x for x in run.stdout.splitlines() if x.startswith("RESULT")]
    result = json.loads(line.removeprefix("RESULT"))
    assert "graphql ServerVersion" in result["requests"], result
    assert len(result["requests"]) == 12
    assert result["orphans"] == []  # a query belongs to the request that made it
    assert any(name.startswith("http.server") for name in result["metrics"])
    assert "graphql.operation.duration" in result["metrics"]
    # Each new label is a new series to store and pay for, so an address that someone made up
    # must not become one. Known routes are told apart.
    assert "made-up" not in json.dumps(result["labels"])
    assert {"readyz", "graphql"} <= {label.get("http.route") for label in result["labels"]}
