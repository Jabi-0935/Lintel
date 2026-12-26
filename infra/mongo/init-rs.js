// Idempotently initialize MongoDB single-node replica set "rs0"
// Uses host "localhost:27017" so both Windows host clients and WSL/local processes
// can connect to mongodb://localhost:27017/?replicaSet=rs0 and run transactions.

const targetHost = "localhost:27017";

function sleepMs(ms) {
  sleep(ms);
}

let statusOk = false;
try {
  const st = rs.status();
  if (st.ok === 1) {
    statusOk = true;
    print("[mongo-init] Replica set already initialized.");
  }
} catch (err) {
  print("[mongo-init] Replica set not initialized yet:", err.message);
}

if (!statusOk) {
  const res = rs.initiate({
    _id: "rs0",
    members: [{ _id: 0, host: targetHost }],
  });
  printjson(res);
} else {
  const cfg = rs.conf();
  if (cfg.members && cfg.members.length === 1 && cfg.members[0].host !== targetHost) {
    cfg.members[0].host = targetHost;
    cfg.version = (cfg.version || 1) + 1;
    print("[mongo-init] Updating primary member host to", targetHost);
    rs.reconfig(cfg, { force: true });
  }
}

for (let i = 0; i < 60; i++) {
  const hello = db.hello();
  if (hello.isWritablePrimary) {
    print("[mongo-init] Replica set rs0 is PRIMARY and ready for transactions.");
    quit(0);
  }
  sleepMs(1000);
}

print("[mongo-init] Timed out waiting for rs0 to become PRIMARY.");
quit(1);
