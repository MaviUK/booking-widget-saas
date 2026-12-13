// A tab change changes visibility only; all form controls stay mounted.
export const DASHBOARD_TABS = Object.freeze(['overview','services','layout','scheduling','appearance','connection','emails','testing','website','preview']);
export const SETTINGS_TABS = Object.freeze(['services','layout','scheduling','appearance','website']);
export function dashboardTab(value) {
  return DASHBOARD_TABS.includes(value) ? value : 'overview';
}
export function tabUsesSettings(value) {
  return SETTINGS_TABS.includes(value);
}
export function keyboardTab(current,key) {
  const index = DASHBOARD_TABS.indexOf(dashboardTab(current));
  if (key === 'Home') return DASHBOARD_TABS[0];
  if (key === 'End') return DASHBOARD_TABS[DASHBOARD_TABS.length-1];
  if (key === 'ArrowRight' || key === 'ArrowDown') return DASHBOARD_TABS[(index+1)%DASHBOARD_TABS.length];
  if (key === 'ArrowLeft' || key === 'ArrowUp') return DASHBOARD_TABS[(index+DASHBOARD_TABS.length-1)%DASHBOARD_TABS.length];
  return null;
}

export function applyDashboardTab(getElement,value) {
  const activeTab=dashboardTab(value);
  for (const tab of DASHBOARD_TABS) {
    const active=tab===activeTab;
    const button=getElement('tab-'+tab);
    button.setAttribute('aria-selected',String(active));
    button.tabIndex=active?0:-1;
    getElement('pane-'+tab).hidden=!active;
  }
  getElement('settings-form').hidden=!tabUsesSettings(activeTab);
  return activeTab;
}
