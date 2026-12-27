import { NextResponse } from 'next/server';
import db from '@/lib/server/db';
import { EVENT_SELECT_BASE, EVENT_VISIBLE, EVENT_NO_CACHE_HEADERS, mapEventRow, countRsvps } from '@/lib/server/events';
import { isEventActive } from '@/lib/client/eventSchedule';

export const dynamic = 'force-dynamic';

export async function GET(_request, { params }) {
  const { id } = await params;
  try {
    const eventResult = await db.execute({
      sql: `
        ${EVENT_SELECT_BASE}
        WHERE e.event_id = ? AND ${EVENT_VISIBLE}
        GROUP BY e.event_id
      `,
      args: [id]
    });
    const eventRaw = eventResult.rows[0];
    const event = eventRaw ? mapEventRow(eventRaw) : null;
    if (!event || !isEventActive(event)) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404, headers: EVENT_NO_CACHE_HEADERS });
    }
    const rsvp_count = await countRsvps(id);
    return NextResponse.json({ ...event, rsvp_count }, { headers: EVENT_NO_CACHE_HEADERS });
  } catch (error) {
    console.error('Error fetching event by ID:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500, headers: EVENT_NO_CACHE_HEADERS });
  }
}
