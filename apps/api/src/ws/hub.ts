import type { WebSocket } from 'ws';
import type { AuthGuards, AuthUser } from '../middleware/authz.js';
import { hasPermission } from '@dockpilot/shared';
import { type DockPilotDb, deployments, projectDatabases } from '@dockpilot/db';
import { eq } from '@dockpilot/db';

interface ClientState {
  socket: WebSocket;
  user: AuthUser;
  channels: Set<string>;
}

export class WebSocketHub {
  private readonly clients = new Set<ClientState>();

  constructor(
    private readonly db: DockPilotDb,
    private readonly guards: AuthGuards,
  ) {}

  registerConnection(socket: WebSocket, user: AuthUser): void {
    const client: ClientState = {
      socket,
      user,
      channels: new Set(),
    };
    this.clients.add(client);

    socket.send(JSON.stringify({ type: 'connected', userId: user.id, role: user.role }));

    socket.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; channel?: string };
        if (msg.type === 'subscribe' && typeof msg.channel === 'string') {
          const allowed = await this.authorizeChannel(client.user, msg.channel);
          if (!allowed) {
            socket.send(JSON.stringify({ type: 'error', channel: msg.channel, error: 'Forbidden channel subscription' }));
            return;
          }
          client.channels.add(msg.channel);
          socket.send(JSON.stringify({ type: 'subscribed', channel: msg.channel }));
        } else if (msg.type === 'unsubscribe' && typeof msg.channel === 'string') {
          client.channels.delete(msg.channel);
          socket.send(JSON.stringify({ type: 'unsubscribed', channel: msg.channel }));
        }
      } catch {
        socket.send(JSON.stringify({ type: 'error', error: 'Invalid WebSocket message format' }));
      }
    });

    socket.on('close', () => {
      this.clients.delete(client);
    });
  }

  private async authorizeChannel(user: AuthUser, channel: string): Promise<boolean> {
    if (channel === 'system:metrics') {
      return hasPermission(user.role, 'monitoring:read_host');
    }

    if (channel.startsWith('project:')) {
      const projectId = channel.slice('project:'.length);
      if (!hasPermission(user.role, 'project:read')) return false;
      const access = await this.guards.canAccessProject(user, projectId);
      return access.allowed;
    }

    if (channel.startsWith('deployment:')) {
      const deploymentId = channel.slice('deployment:'.length);
      if (!hasPermission(user.role, 'logs:read')) return false;
      const [dep] = await this.db
        .select({ projectId: deployments.projectId })
        .from(deployments)
        .where(eq(deployments.id, deploymentId))
        .limit(1);
      if (!dep) return false;
      const access = await this.guards.canAccessProject(user, dep.projectId);
      return access.allowed;
    }

    if (channel.startsWith('database:')) {
      const databaseId = channel.slice('database:'.length);
      if (!hasPermission(user.role, 'database:manage')) return false;
      const [projDb] = await this.db
        .select({ projectId: projectDatabases.projectId })
        .from(projectDatabases)
        .where(eq(projectDatabases.id, databaseId))
        .limit(1);
      if (!projDb) return false;
      const access = await this.guards.canAccessProject(user, projDb.projectId);
      return access.allowed;
    }

    return false;
  }

  broadcast(channel: string, event: Record<string, unknown>): void {
    const payload = JSON.stringify({ channel, ...event, timestamp: new Date().toISOString() });
    for (const client of this.clients) {
      if (client.channels.has(channel) && client.socket.readyState === 1) {
        client.socket.send(payload);
      }
    }
  }
}
