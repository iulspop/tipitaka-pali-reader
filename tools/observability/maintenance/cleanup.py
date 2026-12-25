"""Private cron endpoint. Never accept a bucket, filter or clock from a caller."""
import os
import time
from http.server import HTTPServer, BaseHTTPRequestHandler
from pyiceberg.catalog import load_catalog
from pyiceberg.expressions import LessThan
from pyiceberg.types import LongType
from pyiceberg.exceptions import NoSuchTableError

DAY = 86400000
# Reserve time for a retry and for expiration of superseded snapshots.
def cutoff(now):
    return (now // DAY - 362) * DAY

def maintain(suffix, table, now, check=False):
    bucket = "tpr-telemetry-production-" + suffix
    account = os.environ["ACCOUNT"]
    catalog = load_catalog("tpr", type="rest",
        uri=f"https://catalog.cloudflarestorage.com/{account}/{bucket}",
        warehouse=f"{account}_{bucket}", token=os.environ["CLEANUP_TOKEN"],
        **{"header.X-Iceberg-Access-Delegation": "vended-credentials"})
    try:
        events = catalog.load_table(("tpr", table))
    except NoSuchTableError:
        if suffix == "continuous" and now < 1798416000000:
            return
        raise
    field = events.schema().find_field("received_at_ms")
    if not isinstance(field.field_type, LongType) or not events.location().startswith(f"s3://{bucket}/"):
        raise ValueError("Unexpected telemetry table")
    if check or cutoff(now) <= 1797987424407:
        return
    expired = LessThan("received_at_ms", cutoff(now))
    if next(iter(events.scan(row_filter=expired).plan_files()), None) is not None:
        events.delete(expired)

def run(check=False):
    now = time.time_ns() // 1000000
    failures = []
    for suffix, table in [("20261221", "events_20261221"), ("continuous", "events_continuous")]:
        try:
            maintain(suffix, table, now, check)
        except Exception as exc:
            failures.append((suffix, type(exc).__name__))
    return failures

class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/expire":
            self.send_error(404)
            return
        failures = run()
        self.send_response(500 if failures else 204)
        self.end_headers()
        if failures:
            self.wfile.write(str(failures).encode())

if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
