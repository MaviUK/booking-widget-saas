/**
 * Only offer one-off website services that are actually mapped to a current
 * Squeegee service. This is presentation logic, not authorisation: the server
 * independently verifies the exact mapping and customer before any POST.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function eligibleSqueegeeJobChoices(settings, liveCatalog) {
  if (!Array.isArray(settings?.services) || !Array.isArray(liveCatalog)) return [];
  const catalog = new Map(liveCatalog.filter(s =>
    s && UUID.test(s.id || '') && typeof s.description === 'string' &&
    s.description.trim().length > 0
  ).map(s => [s.id.toLowerCase(), s.description.trim()]));
  const used = new Set();
  return settings.services.flatMap(service => {
    if (!service || service.cadence !== 'one_off' ||
        !/^[a-z0-9-]{1,40}$/.test(service.id || '') ||
        !UUID.test(service.squeegeeServiceId || '') ||
        used.has(service.id)) return [];
    const description = catalog.get(service.squeegeeServiceId.toLowerCase());
    if (!description) return [];
    used.add(service.id);
    return [{
      id: service.id,
      label: description + ' — new unscheduled £0 test job',
      websiteService: service.name
    }];
  });
}
