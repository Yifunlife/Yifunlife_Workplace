import { BusinessDatabase as SnapshotDatabase } from './cloudflare/business-database.js';

export function needsAndroidMaintenance(snapshot) {
  const work = {
    android_devices: new Set(['active']),
    android_tasks: new Set(['queued', 'running']),
    android_deliveries: new Set(['pending', 'retry', 'sending']),
    android_alerts: new Set(['open'])
  };
  return snapshot.tables.some(table => {
    const states = work[table.name];
    if (!states) return false;
    const column = table.columns.indexOf('state');
    return column >= 0 && table.rows.some(row => states.has(row[column]));
  });
}

export function idleMaintenanceDue(scheduledTime, intervalMinutes) {
  const interval = Number(intervalMinutes);
  if (!Number.isInteger(interval) || interval < 1 || interval > 60 || 60 % interval !== 0) {
    throw new Error('Invalid idle maintenance interval');
  }
  return Math.floor(scheduledTime / 60000) % interval === 0;
}

export class BusinessDatabase extends SnapshotDatabase {
  snapshot() {
    // Instance-local only. All changes use the inherited atomic revision protocol.
    return this.cachedSnapshot ??= super.snapshot();
  }
  commit(payload) {
    const response = super.commit(payload);
    if (response.ok) this.cachedSnapshot = undefined;
    return response;
  }
  async fetch(request) {
    if (request.method === 'GET' && new URL(request.url).pathname === '/maintenance-status') {
      return Response.json({ required: needsAndroidMaintenance(this.snapshot()) });
    }
    return super.fetch(request);
  }
}
