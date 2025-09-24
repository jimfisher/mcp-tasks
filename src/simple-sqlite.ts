import { readFile, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import initSqlJs, { Database } from 'sql.js';
import {
  Task,
  TaskGroup,
  TaskStatus,
  CreateTaskRequest,
  UpdateTaskRequest,
  CreateGroupRequest,
  CreateStatusRequest,
  AddTaskReferenceRequest,
  TaskFilter,
  BulkCreateTasksRequest,
  BulkUpdateTasksRequest,
  BulkStatusChangeRequest,
  BulkOperationResult,
} from './types.js';

export class SimpleSQLiteTaskManager {
  private db: Database | null = null;
  private dbPath: string;

  constructor(dbPath?: string) {
    this.dbPath = dbPath || path.join(process.env.HOME || process.cwd(), '.mcp-tasks.sqlite');
  }

  async initialize(): Promise<void> {
    const SQL = await initSqlJs();

    if (existsSync(this.dbPath)) {
      const data = await readFile(this.dbPath);
      this.db = new SQL.Database(data);
    } else {
      this.db = new SQL.Database();
      await this.createSchema();
      await this.save();
    }
  }

  private async createSchema(): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    // Create tables using simple string concatenation for better compatibility
    const now = new Date().toISOString();

    this.db.run(`
      CREATE TABLE IF NOT EXISTS statuses (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT,
        description TEXT,
        is_default INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS groups_table (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        color TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT,
        summary TEXT,
        status_id TEXT NOT NULL,
        group_id TEXT,
        priority TEXT,
        tags TEXT,
        assignee TEXT,
        due_date TEXT,
        estimated_hours REAL,
        actual_hours REAL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT
      )
    `);

    // Insert default statuses
    this.db.run(`INSERT OR IGNORE INTO statuses VALUES ('todo', 'To Do', '#6B7280', 'Tasks that are planned but not yet started', 1, '${now}', '${now}')`);
    this.db.run(`INSERT OR IGNORE INTO statuses VALUES ('in-progress', 'In Progress', '#3B82F6', 'Tasks currently being worked on', 0, '${now}', '${now}')`);
    this.db.run(`INSERT OR IGNORE INTO statuses VALUES ('done', 'Done', '#10B981', 'Completed tasks', 0, '${now}', '${now}')`);
  }

  async save(): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');
    const data = this.db.export();
    await writeFile(this.dbPath, data);
  }

  private getDefaultStatusId(): string {
    if (!this.db) throw new Error('Database not initialized');
    const result = this.db.exec('SELECT id FROM statuses WHERE is_default = 1 LIMIT 1');
    return result[0]?.values[0]?.[0] as string || 'todo';
  }

  async createTask(request: CreateTaskRequest): Promise<Task> {
    if (!this.db) throw new Error('Database not initialized');

    const now = new Date().toISOString();
    const statusId = request.statusId || this.getDefaultStatusId();
    const taskId = randomUUID();

    this.db.run(`
      INSERT INTO tasks (
        id, title, description, summary, status_id, group_id, priority,
        tags, assignee, due_date, estimated_hours, actual_hours,
        created_at, updated_at
      ) VALUES (
        '${taskId}', '${this.escape(request.title)}',
        '${this.escape(request.description || '')}', '${this.escape(request.summary || '')}',
        '${statusId}', '${request.groupId || ''}', '${request.priority || ''}',
        '${JSON.stringify(request.tags || [])}', '${request.assignee || ''}',
        '${request.dueDate || ''}', ${request.estimatedHours || 0}, 0,
        '${now}', '${now}'
      )
    `);

    await this.save();
    return this.getTask(taskId) as Promise<Task>;
  }

  private escape(str: string): string {
    return str.replace(/'/g, "''");
  }

  async getTask(id: string): Promise<Task | null> {
    if (!this.db) throw new Error('Database not initialized');

    const result = this.db.exec(`SELECT * FROM tasks WHERE id = '${id}'`);
    if (!result[0] || !result[0].values[0]) return null;

    const row = result[0].values[0];
    const columns = result[0].columns;

    const task: any = {};
    columns.forEach((col, idx) => {
      task[col] = row[idx];
    });

    return {
      id: task.id as string,
      title: task.title as string,
      description: task.description as string,
      summary: task.summary as string,
      statusId: task.status_id as string,
      groupId: task.group_id as string || undefined,
      priority: task.priority as any,
      tags: JSON.parse(task.tags as string || '[]'),
      assignee: task.assignee as string,
      dueDate: task.due_date as string,
      estimatedHours: task.estimated_hours as number,
      actualHours: task.actual_hours as number,
      references: [], // Simplified for now
      statusHistory: [{ // Simplified for now
        toStatusId: task.status_id as string,
        timestamp: task.created_at as string,
        note: 'Task created'
      }],
      createdAt: task.created_at as string,
      updatedAt: task.updated_at as string,
      completedAt: task.completed_at as string
    };
  }

  async updateTask(request: UpdateTaskRequest): Promise<Task> {
    if (!this.db) throw new Error('Database not initialized');

    const task = await this.getTask(request.id);
    if (!task) {
      throw new Error(`Task with id ${request.id} not found`);
    }

    const now = new Date().toISOString();
    const updates: string[] = [];

    if (request.title !== undefined) updates.push(`title = '${this.escape(request.title)}'`);
    if (request.description !== undefined) updates.push(`description = '${this.escape(request.description)}'`);
    if (request.summary !== undefined) updates.push(`summary = '${this.escape(request.summary)}'`);
    if (request.statusId !== undefined) updates.push(`status_id = '${request.statusId}'`);
    if (request.groupId !== undefined) updates.push(`group_id = '${request.groupId}'`);
    if (request.priority !== undefined) updates.push(`priority = '${request.priority}'`);
    if (request.tags !== undefined) updates.push(`tags = '${JSON.stringify(request.tags)}'`);
    if (request.assignee !== undefined) updates.push(`assignee = '${this.escape(request.assignee)}'`);
    if (request.dueDate !== undefined) updates.push(`due_date = '${request.dueDate}'`);
    if (request.estimatedHours !== undefined) updates.push(`estimated_hours = ${request.estimatedHours}`);
    if (request.actualHours !== undefined) updates.push(`actual_hours = ${request.actualHours}`);

    updates.push(`updated_at = '${now}'`);

    if (request.statusId === 'done') {
      updates.push(`completed_at = '${now}'`);
    }

    this.db.run(`UPDATE tasks SET ${updates.join(', ')} WHERE id = '${request.id}'`);

    await this.save();
    return this.getTask(request.id) as Promise<Task>;
  }

  async getTasks(filter?: TaskFilter): Promise<Task[]> {
    if (!this.db) throw new Error('Database not initialized');

    let query = 'SELECT * FROM tasks WHERE 1=1';

    if (filter?.statusIds?.length) {
      const statusList = filter.statusIds.map(id => `'${id}'`).join(',');
      query += ` AND status_id IN (${statusList})`;
    }

    if (filter?.search) {
      const searchTerm = this.escape(filter.search);
      query += ` AND (title LIKE '%${searchTerm}%' OR description LIKE '%${searchTerm}%')`;
    }

    query += ' ORDER BY created_at DESC';

    const result = this.db.exec(query);
    if (!result[0]) return [];

    const tasks: Task[] = [];
    const columns = result[0].columns;

    for (const row of result[0].values) {
      const task: any = {};
      columns.forEach((col, idx) => {
        task[col] = row[idx];
      });

      tasks.push({
        id: task.id as string,
        title: task.title as string,
        description: task.description as string,
        summary: task.summary as string,
        statusId: task.status_id as string,
        groupId: task.group_id as string || undefined,
        priority: task.priority as any,
        tags: JSON.parse(task.tags as string || '[]'),
        assignee: task.assignee as string,
        dueDate: task.due_date as string,
        estimatedHours: task.estimated_hours as number,
        actualHours: task.actual_hours as number,
        references: [],
        statusHistory: [{
          toStatusId: task.status_id as string,
          timestamp: task.created_at as string,
          note: 'Task created'
        }],
        createdAt: task.created_at as string,
        updatedAt: task.updated_at as string,
        completedAt: task.completed_at as string
      });
    }

    return tasks;
  }

  async deleteTask(id: string): Promise<boolean> {
    if (!this.db) throw new Error('Database not initialized');

    const before = this.db.exec(`SELECT COUNT(*) as count FROM tasks`);
    this.db.run(`DELETE FROM tasks WHERE id = '${id}'`);
    const after = this.db.exec(`SELECT COUNT(*) as count FROM tasks`);

    const deleted = (before[0]?.values[0]?.[0] as number) > (after[0]?.values[0]?.[0] as number);

    if (deleted) {
      await this.save();
      return true;
    }
    return false;
  }

  async createGroup(request: CreateGroupRequest): Promise<TaskGroup> {
    if (!this.db) throw new Error('Database not initialized');

    const now = new Date().toISOString();
    const groupId = randomUUID();

    this.db.run(`
      INSERT INTO groups_table (id, name, description, color, created_at, updated_at)
      VALUES ('${groupId}', '${this.escape(request.name)}', '${this.escape(request.description || '')}',
              '${request.color || ''}', '${now}', '${now}')
    `);

    await this.save();

    return {
      id: groupId,
      name: request.name,
      description: request.description,
      color: request.color,
      createdAt: now,
      updatedAt: now
    };
  }

  async getGroups(): Promise<TaskGroup[]> {
    if (!this.db) throw new Error('Database not initialized');

    const result = this.db.exec('SELECT * FROM groups_table ORDER BY created_at DESC');
    if (!result[0]) return [];

    const groups: TaskGroup[] = [];
    const columns = result[0].columns;

    for (const row of result[0].values) {
      const group: any = {};
      columns.forEach((col, idx) => {
        group[col] = row[idx];
      });

      groups.push({
        id: group.id as string,
        name: group.name as string,
        description: group.description as string,
        color: group.color as string,
        createdAt: group.created_at as string,
        updatedAt: group.updated_at as string
      });
    }

    return groups;
  }

  async deleteGroup(id: string): Promise<boolean> {
    if (!this.db) throw new Error('Database not initialized');

    this.db.run(`UPDATE tasks SET group_id = '' WHERE group_id = '${id}'`);
    this.db.run(`DELETE FROM groups_table WHERE id = '${id}'`);

    await this.save();
    return true;
  }

  async createStatus(request: CreateStatusRequest): Promise<TaskStatus> {
    if (!this.db) throw new Error('Database not initialized');

    const now = new Date().toISOString();
    const statusId = randomUUID();

    if (request.isDefault) {
      this.db.run('UPDATE statuses SET is_default = 0');
    }

    this.db.run(`
      INSERT INTO statuses (id, name, color, description, is_default, created_at, updated_at)
      VALUES ('${statusId}', '${this.escape(request.name)}', '${request.color || ''}',
              '${this.escape(request.description || '')}', ${request.isDefault ? 1 : 0}, '${now}', '${now}')
    `);

    await this.save();

    return {
      id: statusId,
      name: request.name,
      color: request.color,
      description: request.description,
      isDefault: request.isDefault || false,
      createdAt: now,
      updatedAt: now
    };
  }

  async getStatuses(): Promise<TaskStatus[]> {
    if (!this.db) throw new Error('Database not initialized');

    const result = this.db.exec('SELECT * FROM statuses ORDER BY created_at ASC');
    if (!result[0]) return [];

    const statuses: TaskStatus[] = [];
    const columns = result[0].columns;

    for (const row of result[0].values) {
      const status: any = {};
      columns.forEach((col, idx) => {
        status[col] = row[idx];
      });

      statuses.push({
        id: status.id as string,
        name: status.name as string,
        color: status.color as string,
        description: status.description as string,
        isDefault: Boolean(status.is_default),
        createdAt: status.created_at as string,
        updatedAt: status.updated_at as string
      });
    }

    return statuses;
  }

  async deleteStatus(id: string): Promise<boolean> {
    if (!this.db) throw new Error('Database not initialized');

    // Check if any tasks use this status
    const countResult = this.db.exec(`SELECT COUNT(*) as count FROM tasks WHERE status_id = '${id}'`);
    const count = countResult[0]?.values[0]?.[0] as number;

    if (count > 0) {
      throw new Error(`Cannot delete status: ${count} tasks are using this status`);
    }

    this.db.run(`DELETE FROM statuses WHERE id = '${id}'`);
    await this.save();
    return true;
  }

  // Simplified implementations for the remaining methods
  async addTaskReference(request: AddTaskReferenceRequest): Promise<Task> {
    // Simplified - just return the task without adding references for now
    const task = await this.getTask(request.taskId);
    if (!task) throw new Error(`Task with id ${request.taskId} not found`);
    return task;
  }

  async removeTaskReference(taskId: string, referencedTaskId: string, type: string): Promise<Task> {
    const task = await this.getTask(taskId);
    if (!task) throw new Error(`Task with id ${taskId} not found`);
    return task;
  }

  async getTaskReferences(taskId: string): Promise<{ outgoing: Task[], incoming: Task[] }> {
    return { outgoing: [], incoming: [] };
  }

  // Bulk operations - reuse existing methods
  async bulkCreateTasks(request: BulkCreateTasksRequest): Promise<BulkOperationResult> {
    const errors: Array<{ taskId?: string; error: string }> = [];
    const createdTasks: Task[] = [];

    for (const taskRequest of request.tasks) {
      try {
        const taskData = {
          ...taskRequest,
          groupId: taskRequest.groupId || request.groupId,
          statusId: taskRequest.statusId || request.statusId || this.getDefaultStatusId(),
          assignee: taskRequest.assignee || request.assignee,
          tags: [...(taskRequest.tags || []), ...(request.tags || [])]
        };

        const task = await this.createTask(taskData);
        createdTasks.push(task);
      } catch (error) {
        errors.push({
          error: `Failed to create task "${taskRequest.title}": ${(error as Error).message}`
        });
      }
    }

    return {
      success: errors.length === 0,
      processedCount: createdTasks.length,
      totalCount: request.tasks.length,
      errors,
      tasks: createdTasks
    };
  }

  async bulkUpdateTasks(request: BulkUpdateTasksRequest): Promise<BulkOperationResult> {
    const errors: Array<{ taskId?: string; error: string }> = [];
    const updatedTasks: Task[] = [];

    for (const taskId of request.taskIds) {
      try {
        const updateRequest = { ...request.updates, id: taskId };
        const task = await this.updateTask(updateRequest);
        updatedTasks.push(task);
      } catch (error) {
        errors.push({
          taskId,
          error: (error as Error).message
        });
      }
    }

    return {
      success: errors.length === 0,
      processedCount: updatedTasks.length,
      totalCount: request.taskIds.length,
      errors,
      tasks: updatedTasks
    };
  }

  async bulkChangeStatus(request: BulkStatusChangeRequest): Promise<BulkOperationResult> {
    const errors: Array<{ taskId?: string; error: string }> = [];
    const updatedTasks: Task[] = [];

    for (const taskId of request.taskIds) {
      try {
        const task = await this.getTask(taskId);
        if (!task) {
          errors.push({
            taskId,
            error: 'Task not found'
          });
          continue;
        }

        if (task.statusId === request.statusId) {
          updatedTasks.push(task);
          continue;
        }

        const updatedTask = await this.updateTask({
          id: taskId,
          statusId: request.statusId
        });

        updatedTasks.push(updatedTask);
      } catch (error) {
        errors.push({
          taskId,
          error: (error as Error).message
        });
      }
    }

    return {
      success: errors.length === 0,
      processedCount: updatedTasks.length,
      totalCount: request.taskIds.length,
      errors,
      tasks: updatedTasks
    };
  }
}