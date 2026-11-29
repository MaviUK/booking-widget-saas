/**
 * Display the complete current Squeegee service catalogue independently of
 * website form mappings. Only UUIDs supported by the existing job-write
 * adapter may be selected for the supervised £0 test.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SERVICE_ID = /^[a-zA-Z0-9_-]{6,100}$/;

export function eligibleSqueegeeJobChoices(liveCatalog) {
  if (!Array.isArray(liveCatalog)) return [];
  const seen = new Set();
  return liveCatalog.flatMap(service => {
    if (!service || typeof service.id !== 'string' || !SERVICE_ID.test(service.id) ||
        typeof service.description !== 'string' || !service.description.trim() ||
        service.description.trim().length > 100) return [];
    const key = service.id.toLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    const selectable = UUID.test(service.id);
    return [{
      id: service.id,
      label: service.description.trim() + (selectable ? '' : ' — unsupported test job ID'),
      selectable
    }];
  });
}

/** Server-side validation against a freshly fetched, business-scoped list. */
export function resolveSqueegeeTestService(liveCatalog, selectedId) {
  if (typeof selectedId !== 'string' || !UUID.test(selectedId)) return null;
  return eligibleSqueegeeJobChoices(liveCatalog).find(service =>
    service.selectable && service.id.toLowerCase() === selectedId.toLowerCase()
  ) || null;
}
