export function health(_req, res) {
  res.json({ data: { status: 'ok', service: 'bkg-api' } });
}
export function readiness(databaseReady) {
  return (_req, res) => {
    const ready = databaseReady();
    res.status(ready ? 200 : 503).json({ data: { status: ready ? 'ready' : 'not_ready' } });
  };
}
