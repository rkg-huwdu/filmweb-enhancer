// Minimalny przekaźnik nostr (NIP-01) w pamięci — do testów, bez wychodzenia do sieci.
import { WebSocketServer } from 'ws';
import { matchFilters } from 'nostr-tools/filter';
import { verifyEvent } from 'nostr-tools/pure';

export async function startRelay() {
  const events = new Map();
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve) => server.once('listening', resolve));

  server.on('connection', (socket) => {
    const subs = new Map();
    const send = (...message) => socket.send(JSON.stringify(message));
    socket.on('message', (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const [type, ...rest] = message;
      if (type === 'EVENT') {
        const [event] = rest;
        if (!verifyEvent(event)) return send('OK', event.id, false, 'invalid: bad signature');
        events.set(event.id, event);
        send('OK', event.id, true, '');
        for (const client of server.clients) {
          for (const [id, filters] of client.subs || []) {
            if (matchFilters(filters, event)) client.send(JSON.stringify(['EVENT', id, event]));
          }
        }
      } else if (type === 'REQ') {
        const [id, ...filters] = rest;
        subs.set(id, filters);
        socket.subs = subs;
        for (const event of events.values()) {
          if (matchFilters(filters, event)) send('EVENT', id, event);
        }
        send('EOSE', id);
      } else if (type === 'CLOSE') {
        subs.delete(rest[0]);
      }
    });
  });

  return {
    url: `ws://127.0.0.1:${server.address().port}`,
    events,
    async stop() {
      for (const client of server.clients) client.terminate();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
