"""Exercise the real Iceberg predicate against a temporary SQLite catalog."""
from tempfile import TemporaryDirectory
import pyarrow as pa
from pyiceberg.catalog import load_catalog
from pyiceberg.expressions import LessThan
from cleanup import cutoff, DAY

now = 19000 * DAY + 5000
edge = cutoff(now)
assert 362 * DAY <= now - edge < 363 * DAY
with TemporaryDirectory() as root:
    catalog = load_catalog("fixture", type="sql", uri=f"sqlite:///{root}/test.db",
                           warehouse=f"file://{root}")
    catalog.create_namespace("tpr")
    rows = pa.table({"received_at_ms": [edge - 1, edge, now]})
    table = catalog.create_table("tpr.events", schema=rows.schema)
    table.append(rows)
    for _ in range(2):
        table.delete(LessThan("received_at_ms", edge))
        assert table.scan().to_arrow().column(0).to_pylist() == [edge, now]
