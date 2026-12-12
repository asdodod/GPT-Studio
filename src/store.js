import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicJson } from './runtime.js';

export class Store {
  constructor(root) { this.root = root; this.chats = new Map(); this.writes = new Map(); }
  async init() {
    await fs.mkdir(path.join(this.root, 'chats'), { recursive: true });
    for (const file of await fs.readdir(path.join(this.root, 'chats'))) {
      if (!/^[0-9a-f-]{36}\.json$/.test(file)) continue;
      const chat = await fs.readFile(path.join(this.root, 'chats', file), 'utf8').then(JSON.parse).catch(() => null);
      if (chat?.id === file.slice(0, -5) && Array.isArray(chat.messages)) this.chats.set(chat.id, chat);
    }
  }
  list() { return [...this.chats.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(({ messages, ...chat }) => ({ ...chat, messageCount: messages.length })); }
  get(id) { const chat = this.chats.get(id); if (!chat) throw new Error('Chat not found'); return chat; }
  async create(title = 'Новый чат') {
    const chat = { id: randomUUID(), title, threadId: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messages: [] };
    this.chats.set(chat.id, chat); await this.save(chat); return chat;
  }
  save(chat) {
    chat.updatedAt = new Date().toISOString();
    const snapshot = structuredClone(chat);
    const next = (this.writes.get(chat.id) || Promise.resolve()).catch(() => {}).then(() => atomicJson(path.join(this.root, 'chats', `${chat.id}.json`), snapshot));
    this.writes.set(chat.id, next); return next;
  }
  async append(chat, message) { chat.messages.push({ id: randomUUID(), at: new Date().toISOString(), ...message }); await this.save(chat); }
  async delete(id) {
    this.get(id);
    await this.writes.get(id);
    await fs.unlink(path.join(this.root, 'chats', `${id}.json`));
    this.chats.delete(id); this.writes.delete(id);
  }
}
