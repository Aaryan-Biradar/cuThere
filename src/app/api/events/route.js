import { NextResponse } from 'next/server';
import db from '@/lib/server/db';
import { EVENT_SELECT_BASE, EVENT_VISIBLE, EVENT_NO_CACHE_HEADERS, mapEventRow } from '@/lib/server/events';
import { isEventActive } from '@/lib/client/eventSchedule';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const result = await db.execute({
      sql: `
        ${EVENT_SELECT_BASE}
        WHERE ${EVENT_VISIBLE}
        GROUP BY e.event_id
      `,
      args: []
    });
    const now = Date.now();
    const events = result.rows.map(mapEventRow).filter(event => isEventActive(event, now));
    return NextResponse.json(events, { headers: EVENT_NO_CACHE_HEADERS });
  } catch (error) {
    console.error('Error fetching events from DB:', error);
    return NextResponse.json([], { status: 500, headers: EVENT_NO_CACHE_HEADERS });
  }
}
