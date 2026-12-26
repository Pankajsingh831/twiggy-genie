import type pg from "pg";
import { DomainError } from "./errors.js";

export interface ConversationRow {
  id: string;
  user_id: string;
  title: string;
  approval_state: string;
  active_confirmation_id: string | null;
  active_confirmation_expires_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  user_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  tool_trace: unknown[];
  created_at: Date;
}

export interface ConversationView {
  id: string;
  title: string;
  approval_state: string;
  active_confirmation_id: string | null;
  active_confirmation_expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MessageView {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  tool_trace: unknown[];
  created_at: string;
}

function mapConversation(row: ConversationRow): ConversationView {
  return {
    id: row.id,
    title: row.title,
    approval_state: row.approval_state,
    active_confirmation_id: row.active_confirmation_id,
    active_confirmation_expires_at: row.active_confirmation_expires_at
      ? row.active_confirmation_expires_at.toISOString()
      : null,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

function mapMessage(row: MessageRow): MessageView {
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    role: row.role,
    content: row.content,
    tool_trace: Array.isArray(row.tool_trace) ? row.tool_trace : [],
    created_at: row.created_at.toISOString(),
  };
}

export class ConversationService {
  constructor(private readonly pool: pg.Pool) {}

  async listConversations(userId: string): Promise<ConversationView[]> {
    const res = await this.pool.query<ConversationRow>(
      `SELECT * FROM conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 50`,
      [userId],
    );
    return res.rows.map(mapConversation);
  }

  async createConversation(userId: string, title = "New order"): Promise<ConversationView> {
    const res = await this.pool.query<ConversationRow>(
      `INSERT INTO conversations (user_id, title) VALUES ($1, $2) RETURNING *`,
      [userId, title],
    );
    return mapConversation(res.rows[0]!);
  }

  async deleteConversation(userId: string, conversationId: string): Promise<void> {
    const res = await this.pool.query(
      `DELETE FROM conversations WHERE id = $1 AND user_id = $2`,
      [conversationId, userId],
    );
    if ((res.rowCount ?? 0) === 0) {
      throw new DomainError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
    }
  }

  async getConversation(
    userId: string,
    conversationId: string,
  ): Promise<{ conversation: ConversationView; messages: MessageView[] }> {
    const convRes = await this.pool.query<ConversationRow>(
      `SELECT * FROM conversations WHERE id = $1 AND user_id = $2`,
      [conversationId, userId],
    );
    const conv = convRes.rows[0];
    if (!conv) {
      throw new DomainError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
    }
    const msgRes = await this.pool.query<MessageRow>(
      `SELECT * FROM messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at ASC, id ASC`,
      [conversationId, userId],
    );
    return {
      conversation: mapConversation(conv),
      messages: msgRes.rows.map(mapMessage),
    };
  }

  async addMessage(
    userId: string,
    conversationId: string,
    role: "user" | "assistant" | "system",
    content: string,
    toolTrace: unknown[] = [],
  ): Promise<MessageView> {
    const res = await this.pool.query<MessageRow>(
      `INSERT INTO messages (conversation_id, user_id, role, content, tool_trace)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING *`,
      [conversationId, userId, role, content, JSON.stringify(toolTrace)],
    );
    await this.pool.query(`UPDATE conversations SET updated_at = now() WHERE id = $1 AND user_id = $2`, [
      conversationId,
      userId,
    ]);
    return mapMessage(res.rows[0]!);
  }

  async updateState(
    userId: string,
    conversationId: string,
    patch: {
      title?: string;
      approval_state?: string;
      active_confirmation_id?: string | null;
      active_confirmation_expires_at?: Date | null;
    },
  ): Promise<ConversationView> {
    const fields: string[] = [];
    const values: unknown[] = [];
    let idx = 1;
    if (patch.title !== undefined) {
      fields.push(`title = $${idx++}`);
      values.push(patch.title);
    }
    if (patch.approval_state !== undefined) {
      fields.push(`approval_state = $${idx++}`);
      values.push(patch.approval_state);
    }
    if (patch.active_confirmation_id !== undefined) {
      fields.push(`active_confirmation_id = $${idx++}`);
      values.push(patch.active_confirmation_id);
    }
    if (patch.active_confirmation_expires_at !== undefined) {
      fields.push(`active_confirmation_expires_at = $${idx++}`);
      values.push(patch.active_confirmation_expires_at);
    }
    fields.push(`updated_at = now()`);
    values.push(conversationId, userId);

    const res = await this.pool.query<ConversationRow>(
      `UPDATE conversations SET ${fields.join(", ")} WHERE id = $${idx++} AND user_id = $${idx} RETURNING *`,
      values,
    );
    const row = res.rows[0];
    if (!row) {
      throw new DomainError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
    }
    return mapConversation(row);
  }
}
