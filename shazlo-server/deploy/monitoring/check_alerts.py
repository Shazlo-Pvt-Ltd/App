"""Tests alerts.yaml with Prometheus's own tool (needs Docker):

    uv run python deploy/monitoring/check_alerts.py

A healthy system for a day must not ring at all. Then one thing at a time goes wrong, and exactly
the alerts listed for it must ring: none missing, none extra.
"""

import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

import yaml

RULES = Path(__file__).with_name("alerts.yaml")
PROMTOOL = (
    "prom/prometheus:v3.17.0"
    "@sha256:a6f2ddb4d32d78318cb4b13444db5bc15121785be19b74599ae1067a9a20761c"
)
ENV = 'deployment_environment="production"'
MINUTES = 26 * 60
MISSED = {"BackupMissing"}
# One sample a minute. "5x1560": stays 5. "0+3x1560": a counter that grows by 3 a minute.
FLAT, GROWS = "{}x" + str(MINUTES), "0+{}x" + str(MINUTES)


def operation(name: str, outcome: str) -> str:
    return (
        f'graphql_operation_duration_seconds_count{{{ENV},operation="{name}",outcome="{outcome}"}}'
    )


def web(route: str, status: int) -> str:
    labels = f'{ENV},http_route="{route}",http_response_status_code="{status}"'
    return f"http_server_request_duration_seconds_count{{{labels}}}"


def feed_bucket(le: str) -> str:
    labels = f'{ENV},operation="Feed",outcome="ok",le="{le}"'
    return f"graphql_operation_duration_seconds_bucket{{{labels}}}"


def run(task: str, outcome: str) -> str:
    return f'tasks_runs_total{{{ENV},task="{task}",outcome="{outcome}"}}'


def queue(name: str) -> str:
    return f'tasks_queued{{{ENV},queue="{name}"}}'


def gauge(name: str) -> str:
    return f"{name}{{{ENV}}}"


READY = f'httpcheck_status{{{ENV},http_status_class="2xx",http_status_code="200"}}'
MEMORY = f'system_memory_utilization_ratio{{{ENV},state="used"}}'
UNKNOWN_QUERY = f'graphql_refused_total{{{ENV},code="persisted_query_not_found"}}'

HEALTHY = {
    READY: FLAT.format(1),
    # The collector sends this one, always 0, from before the first answer.
    f'httpcheck_status{{{ENV},http_status_class="2xx"}}': FLAT.format(0),
    operation("Feed", "ok"): GROWS.format(30),
    operation("CheckoutConfirm", "ok"): GROWS.format(1),
    operation("CheckoutConfirm", "out_of_stock"): GROWS.format(1),  # an answer, not a failure
    operation("Me", "unauthenticated"): GROWS.format(5),
    feed_bucket("0.4"): GROWS.format(28),
    feed_bucket("0.8"): GROWS.format(30),
    feed_bucket("1.5"): GROWS.format(30),
    feed_bucket("+Inf"): GROWS.format(30),
    web("graphql", 200): GROWS.format(40),
    web("api/v1/public/products/<product_id>", 404): GROWS.format(5),
    web("internal/v1/orders/<order_id>/confirm", 500): FLAT.format(9),  # it was repaired
    UNKNOWN_QUERY: "0+1x3 " + FLAT.format(3),
    run("publish_outbox", "succeeded"): GROWS.format(1),
    run("embed_product", "retry"): GROWS.format(1),
    queue("default"): FLAT.format(2),
    queue("embeddings"): FLAT.format(900),
    gauge("orders_unconfirmed_oldest_age_seconds"): FLAT.format(20 * 3600),
    gauge("orders_unpaid_online_oldest_age_seconds"): FLAT.format(16 * 60),
    gauge("payments_unreconciled"): FLAT.format(0),
    gauge("refunds_stuck"): FLAT.format(0),
    gauge("outbox_waiting_oldest_age_seconds"): FLAT.format(90),
    gauge("outbox_failed"): FLAT.format(0),
    gauge("embeddings_waiting_oldest_age_seconds"): FLAT.format(600),
    gauge("embeddings_failed"): FLAT.format(0),
    gauge("firebase_deletions_oldest_age_seconds"): FLAT.format(600),
    gauge("backup_age_seconds"): FLAT.format(20 * 3600),
    gauge("system_filesystem_utilization_ratio"): FLAT.format(0.5),
    MEMORY: FLAT.format(0.5),
    gauge("tlscheck_time_left_seconds"): FLAT.format(90 * 86400),
}

GONE = "_x" + str(MINUTES)
# What goes wrong, the series that change, the alerts that must be ringing a day later.
FAULTS: list[tuple[str, dict[str, str], set[str]]] = [
    (
        "the API is not ready",
        {READY: GONE, web("readyz", 503): GROWS.format(2)},  # asked every 30 seconds
        {"CoreNotReady"},
    ),
    ("the VM is gone", dict.fromkeys(HEALTHY, GONE), {"NothingReported", "SchedulerStopped"}),
    (
        "beat has stopped",
        {
            name: GONE
            for name in HEALTHY
            if name.startswith(
                (
                    "tasks_",
                    "orders_",
                    "outbox_",
                    "embed",
                    "fire",
                    "payments_",
                    "refunds_",
                    "backup_",
                )
            )
        },
        {"SchedulerStopped"},
    ),
    (
        "the workers have stopped",
        {
            run("publish_outbox", "succeeded"): FLAT.format(500),
            run("embed_product", "retry"): FLAT.format(500),
            queue("default"): GROWS.format(1),
        },
        {"WorkersStopped", "QueueBacklog"},
    ),
    (
        "no worker has ever run",
        {run("publish_outbox", "succeeded"): GONE, run("embed_product", "retry"): GONE},
        {"WorkersStopped"},
    ),
    ("a bug", {operation("Feed", "internal_error"): GROWS.format(1)}, {"ServerErrors"}),
    (
        "vendor-admin cannot confirm orders",
        {web("internal/v1/orders/<order_id>/confirm", 500): GROWS.format(1)},
        {"ServerErrors"},
    ),
    (
        # Six in the first minute: the counter starts at 6 and stays there.
        "a new process fails from its first request",
        {web("api/v1/webhooks/razorpay", 500): f"_x{MINUTES - 5} 6x5"},
        {"ServerErrors"},
    ),
    (
        "four failures of one kind and one of another",
        {
            web("api/v1/webhooks/razorpay", 500): f"_x{MINUTES - 5} 4x5",
            operation("Feed", "internal_error"): f"_x{MINUTES - 3} 1x3",
        },
        {"ServerErrors"},
    ),
    ("one failure in a day", {web("api/v1/webhooks/razorpay", 500): f"_x{MINUTES - 5} 1x5"}, set()),
    (
        "checkout is broken",
        {operation("CheckoutStart", "internal_error"): "0+0.1x" + str(MINUTES)},
        {"CheckoutFailing"},
    ),
    (
        # A counter that starts at 1 has not increased, as far as Prometheus can tell.
        "one customer could not check out, five minutes ago",
        {operation("CheckoutStart", "internal_error"): f"_x{MINUTES - 5} 1x5"},
        {"CheckoutFailing"},
    ),
    (
        "Razorpay is down",
        {operation("CheckoutStart", "payment_unavailable"): GROWS.format(1)},
        {"CheckoutFailing"},
    ),
    ("a mismatched release", {UNKNOWN_QUERY: GROWS.format(3)}, {"AppQueriesUnknown"}),
    (
        "a slow feed",
        {feed_bucket("0.4"): GROWS.format(20), feed_bucket("0.8"): GROWS.format(25)},
        {"FeedSlow"},
    ),
    ("unknown money", {gauge("payments_unreconciled"): FLAT.format(1)}, {"PaymentsNeedAPerson"}),
    ("a refund that failed", {gauge("refunds_stuck"): FLAT.format(1)}, {"RefundsStuck"}),
    (
        "a slow vendor",
        {gauge("orders_unconfirmed_oldest_age_seconds"): FLAT.format(40 * 3600)},
        {"OrderUnconfirmed"},
    ),
    (
        "orders are not cancelled",
        {gauge("orders_unconfirmed_oldest_age_seconds"): FLAT.format(50 * 3600)},
        {"OrderUnconfirmed", "OrderTimersStuck"},
    ),
    (
        "unpaid orders hold stock",
        {gauge("orders_unpaid_online_oldest_age_seconds"): FLAT.format(2 * 3600)},
        {"UnpaidOnlineOrders"},
    ),
    (
        "vendor-admin is down",
        {
            gauge("outbox_waiting_oldest_age_seconds"): FLAT.format(3600),
            gauge("outbox_failed"): FLAT.format(4),
        },
        {"OutboxBacklog", "OutboxFailed"},
    ),
    (
        "Firebase deletions wait for more than an hour",
        {gauge("firebase_deletions_oldest_age_seconds"): FLAT.format(3700)},
        {"FirebaseDeletionPending"},
    ),
    ("last night's backup failed", {gauge("backup_age_seconds"): FLAT.format(100_000)}, MISSED),
    ("there has never been a backup", {gauge("backup_age_seconds"): "_x1560"}, MISSED),
    (
        "the embedding service is down",
        {
            gauge("embeddings_waiting_oldest_age_seconds"): FLAT.format(9000),
            gauge("embeddings_failed"): FLAT.format(3),
        },
        {"ProductsNotEmbedded", "EmbeddingsFailed"},
    ),
    ("a task that fails", {run("send_push", "failed"): "0+0.1x" + str(MINUTES)}, {"TaskFailing"}),
    ("one gauge is unreadable", {gauge("outbox_failed"): GONE}, {"BacklogUnreadable"}),
    (
        "the disk fills up",
        {gauge("system_filesystem_utilization_ratio"): FLAT.format(0.85)},
        {"DiskFilling"},
    ),
    (
        "the disk is full",
        {gauge("system_filesystem_utilization_ratio"): FLAT.format(0.95)},
        {"DiskFilling", "DiskAlmostFull"},
    ),
    ("memory runs out", {MEMORY: FLAT.format(0.95)}, {"MemoryLow"}),
    (
        "the certificate runs out",
        {gauge("tlscheck_time_left_seconds"): FLAT.format(86400)},
        {"CertificateExpiring"},
    ),
]


def case(name: str, changes: dict[str, str], ringing: set[str]) -> dict[str, Any]:
    series = {**HEALTHY, **changes}
    return {
        "name": name,
        "interval": "1m",
        "input_series": [{"series": key, "values": values} for key, values in series.items()],
        "promql_expr_test": [
            {
                "expr": 'count by (alertname) (ALERTS{alertstate="firing"})',
                "eval_time": f"{MINUTES}m",
                "exp_samples": [
                    {"labels": f'{{alertname="{alert}"}}', "value": 1} for alert in sorted(ringing)
                ],
            }
        ],
    }


def main() -> int:
    alerts = {
        rule["alert"]
        for group in yaml.safe_load(RULES.read_text("utf-8"))["groups"]
        for rule in group["rules"]
    }
    untested = alerts - set().union(*(ringing for _, _, ringing in FAULTS))
    if untested:
        print("no fault here makes these ring:", ", ".join(sorted(untested)))
        return 1
    tests = {
        "rule_files": ["alerts.yaml"],
        "evaluation_interval": "1m",
        "tests": [case("a healthy day", {}, set()), *(case(*fault) for fault in FAULTS)],
    }
    with tempfile.TemporaryDirectory() as folder:
        Path(folder, "alerts.yaml").write_text(RULES.read_text("utf-8"), "utf-8")
        Path(folder, "tests.yaml").write_text(yaml.safe_dump(tests), "utf-8")
        Path(folder).chmod(0o755)  # promtool runs as another user
        done = subprocess.run(  # noqa: S603
            ["docker", "run", "--rm", "-v", f"{folder}:/m:ro", "--entrypoint", "promtool",  # noqa: S607
             PROMTOOL, "test", "rules", "/m/tests.yaml"],
        )  # fmt: skip
    if done.returncode == 0:
        print(f"{len(alerts)} alerts ring when they should, and only then")
    return done.returncode


if __name__ == "__main__":
    sys.exit(main())
