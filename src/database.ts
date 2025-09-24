import { readFile, writeFile, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import {
  TaskDatabase,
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
  BulkOperationResult
} from './types.js';

export class TaskManager {
  private database: TaskDatabase;
  private dbPath: string;

  constructor(dbPath?: string) {
    this.dbPath = dbPath || path.join(process.env.HOME || process.cwd(), '.mcp-tasks.json');
    this.database = this.getDefaultDatabase();
  }

  private getDefaultDatabase(): TaskDatabase {
    return {
      tasks: [],
      groups: [],
      statuses: [
        {
          id: 'todo',
          name: 'To Do',
          color: '#6B7280',
          description: 'Tasks that are planned but not yet started',
          isDefault: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        },
        {
          id: 'in-progress',
          name: 'In Progress',
          color: '#3B82F6',
          description: 'Tasks currently being worked on',
          isDefault: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        },
        {
          id: 'done',
          name: 'Done',
          color: '#10B981',
          description: 'Completed tasks',
          isDefault: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      ],
      lastUpdated: new Date().toISOString(),
      version: '1.0.0'
    };
  }

  async load(): Promise<void> {
    try {
      if (existsSync(this.dbPath)) {
        const data = await readFile(this.dbPath, 'utf-8');
        this.database = JSON.parse(data);
      } else {
        await this.save();
      }
    } catch (error) {
      console.error('Failed to load database:', error);
      this.database = this.getDefaultDatabase();
      await this.save();
    }
  }

  async save(): Promise<void> {
    try {
      const dir = path.dirname(this.dbPath);
      if (!existsSync(dir)) {
        await mkdir(dir, { recursive: true });
      }

      this.database.lastUpdated = new Date().toISOString();
      await writeFile(this.dbPath, JSON.stringify(this.database, null, 2));
    } catch (error) {
      console.error('Failed to save database:', error);
      throw error;
    }
  }

  private getDefaultStatusId(): string {
    const defaultStatus = this.database.statuses.find(s => s.isDefault);
    return defaultStatus?.id || this.database.statuses[0]?.id || 'todo';
  }

  async createTask(request: CreateTaskRequest): Promise<Task> {
    const now = new Date().toISOString();
    const statusId = request.statusId || this.getDefaultStatusId();

    const task: Task = {
      id: randomUUID(),
      title: request.title,
      description: request.description,
      summary: request.summary,
      statusId,
      groupId: request.groupId,
      priority: request.priority,
      tags: request.tags || [],
      assignee: request.assignee,
      dueDate: request.dueDate,
      estimatedHours: request.estimatedHours,
      actualHours: 0,
      references: [],
      statusHistory: [{
        toStatusId: statusId,
        timestamp: now,
        note: 'Task created'
      }],
      createdAt: now,
      updatedAt: now
    };

    this.database.tasks.push(task);
    await this.save();
    return task;
  }

  async updateTask(request: UpdateTaskRequest): Promise<Task> {
    const taskIndex = this.database.tasks.findIndex(t => t.id === request.id);
    if (taskIndex === -1) {
      throw new Error(`Task with id ${request.id} not found`);
    }

    const task = this.database.tasks[taskIndex];
    const now = new Date().toISOString();
    const oldStatusId = task.statusId;

    Object.assign(task, {
      ...Object.fromEntries(Object.entries(request).filter(([_, v]) => v !== undefined)),
      updatedAt: now
    });

    if (request.statusId && request.statusId !== oldStatusId) {
      task.statusHistory.push({
        fromStatusId: oldStatusId,
        toStatusId: request.statusId,
        timestamp: now
      });

      if (request.statusId === 'done' || this.database.statuses.find(s => s.id === request.statusId)?.name.toLowerCase().includes('complete')) {
        task.completedAt = now;
      }
    }

    this.database.tasks[taskIndex] = task;
    await this.save();
    return task;
  }

  async deleteTask(id: string): Promise<boolean> {
    const initialLength = this.database.tasks.length;
    this.database.tasks = this.database.tasks.filter(t => t.id !== id);

    if (this.database.tasks.length < initialLength) {
      this.database.tasks.forEach(task => {
        task.references = task.references.filter(ref => ref.taskId !== id);
      });
      await this.save();
      return true;
    }
    return false;
  }

  async getTask(id: string): Promise<Task | null> {
    return this.database.tasks.find(t => t.id === id) || null;
  }

  async getTasks(filter?: TaskFilter): Promise<Task[]> {
    let tasks = [...this.database.tasks];

    if (filter) {
      if (filter.statusIds?.length) {
        tasks = tasks.filter(t => filter.statusIds!.includes(t.statusId));
      }
      if (filter.groupIds?.length) {
        tasks = tasks.filter(t => t.groupId && filter.groupIds!.includes(t.groupId));
      }
      if (filter.assignees?.length) {
        tasks = tasks.filter(t => t.assignee && filter.assignees!.includes(t.assignee));
      }
      if (filter.tags?.length) {
        tasks = tasks.filter(t => filter.tags!.some(tag => t.tags?.includes(tag)));
      }
      if (filter.priorities?.length) {
        tasks = tasks.filter(t => t.priority && filter.priorities!.includes(t.priority));
      }
      if (filter.search) {
        const searchLower = filter.search.toLowerCase();
        tasks = tasks.filter(t =>
          t.title.toLowerCase().includes(searchLower) ||
          t.description?.toLowerCase().includes(searchLower) ||
          t.summary?.toLowerCase().includes(searchLower)
        );
      }
    }

    return tasks;
  }

  async createGroup(request: CreateGroupRequest): Promise<TaskGroup> {
    const now = new Date().toISOString();
    const group: TaskGroup = {
      id: randomUUID(),
      name: request.name,
      description: request.description,
      color: request.color,
      createdAt: now,
      updatedAt: now
    };

    this.database.groups.push(group);
    await this.save();
    return group;
  }

  async getGroups(): Promise<TaskGroup[]> {
    return [...this.database.groups];
  }

  async deleteGroup(id: string): Promise<boolean> {
    const initialLength = this.database.groups.length;
    this.database.groups = this.database.groups.filter(g => g.id !== id);

    if (this.database.groups.length < initialLength) {
      this.database.tasks.forEach(task => {
        if (task.groupId === id) {
          task.groupId = undefined;
        }
      });
      await this.save();
      return true;
    }
    return false;
  }

  async createStatus(request: CreateStatusRequest): Promise<TaskStatus> {
    const now = new Date().toISOString();

    if (request.isDefault) {
      this.database.statuses.forEach(status => {
        status.isDefault = false;
      });
    }

    const status: TaskStatus = {
      id: randomUUID(),
      name: request.name,
      color: request.color,
      description: request.description,
      isDefault: request.isDefault || false,
      createdAt: now,
      updatedAt: now
    };

    this.database.statuses.push(status);
    await this.save();
    return status;
  }

  async getStatuses(): Promise<TaskStatus[]> {
    return [...this.database.statuses];
  }

  async deleteStatus(id: string): Promise<boolean> {
    const status = this.database.statuses.find(s => s.id === id);
    if (!status) return false;

    if (status.isDefault) {
      throw new Error('Cannot delete default status');
    }

    const tasksUsingStatus = this.database.tasks.filter(t => t.statusId === id);
    if (tasksUsingStatus.length > 0) {
      throw new Error(`Cannot delete status: ${tasksUsingStatus.length} tasks are using this status`);
    }

    this.database.statuses = this.database.statuses.filter(s => s.id !== id);
    await this.save();
    return true;
  }

  async addTaskReference(request: AddTaskReferenceRequest): Promise<Task> {
    const task = await this.getTask(request.taskId);
    if (!task) {
      throw new Error(`Task with id ${request.taskId} not found`);
    }

    const referencedTask = await this.getTask(request.referencedTaskId);
    if (!referencedTask) {
      throw new Error(`Referenced task with id ${request.referencedTaskId} not found`);
    }

    const existingRef = task.references.find(ref =>
      ref.taskId === request.referencedTaskId && ref.type === request.type
    );

    if (existingRef) {
      throw new Error('Reference already exists');
    }

    task.references.push({
      taskId: request.referencedTaskId,
      type: request.type,
      description: request.description,
      createdAt: new Date().toISOString()
    });

    task.updatedAt = new Date().toISOString();
    await this.save();
    return task;
  }

  async removeTaskReference(taskId: string, referencedTaskId: string, type: string): Promise<Task> {
    const task = await this.getTask(taskId);
    if (!task) {
      throw new Error(`Task with id ${taskId} not found`);
    }

    const initialLength = task.references.length;
    task.references = task.references.filter(ref =>
      !(ref.taskId === referencedTaskId && ref.type === type)
    );

    if (task.references.length === initialLength) {
      throw new Error('Reference not found');
    }

    task.updatedAt = new Date().toISOString();
    await this.save();
    return task;
  }

  async getTaskReferences(taskId: string): Promise<{ outgoing: Task[], incoming: Task[] }> {
    const task = await this.getTask(taskId);
    if (!task) {
      throw new Error(`Task with id ${taskId} not found`);
    }

    const outgoing: Task[] = [];
    for (const ref of task.references) {
      const referencedTask = await this.getTask(ref.taskId);
      if (referencedTask) {
        outgoing.push(referencedTask);
      }
    }

    const incoming = this.database.tasks.filter(t =>
      t.references.some(ref => ref.taskId === taskId)
    );

    return { outgoing, incoming };
  }

  async bulkCreateTasks(request: BulkCreateTasksRequest): Promise<BulkOperationResult> {
    const errors: Array<{ taskId?: string; error: string }> = [];
    const createdTasks: Task[] = [];
    const now = new Date().toISOString();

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

    const status = this.database.statuses.find(s => s.id === request.statusId);
    if (!status) {
      throw new Error(`Status with id ${request.statusId} not found`);
    }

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

        const oldStatusId = task.statusId;
        if (oldStatusId === request.statusId) {
          updatedTasks.push(task);
          continue;
        }

        const now = new Date().toISOString();
        task.statusId = request.statusId;
        task.updatedAt = now;

        task.statusHistory.push({
          fromStatusId: oldStatusId,
          toStatusId: request.statusId,
          timestamp: now,
          note: request.note
        });

        if (request.statusId === 'done' || status.name.toLowerCase().includes('complete')) {
          task.completedAt = now;
        }

        updatedTasks.push(task);
      } catch (error) {
        errors.push({
          taskId,
          error: (error as Error).message
        });
      }
    }

    if (updatedTasks.length > 0) {
      await this.save();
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