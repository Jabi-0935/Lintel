// Verify MongoDB replica set rs0 is PRIMARY and supports multi-document transactions.
const status = rs.status();
if (status.ok !== 1 || status.set !== "rs0") {
  throw new Error("Replica set rs0 is not active: " + JSON.stringify(status));
}
const primary = status.members.find((m) => m.stateStr === "PRIMARY");
if (!primary) {
  throw new Error("No PRIMARY member in rs0: " + JSON.stringify(status));
}

const session = db.getMongo().startSession();
try {
  session.startTransaction();
  const testDb = session.getDatabase("house_infra_check");
  testDb.tx_probe.insertOne({ ok: true, at: new Date() });
  session.abortTransaction();
} finally {
  session.endSession();
}
print("[verify-rs] OK: rs0 PRIMARY=" + primary.name + " transaction probe succeeded.");
