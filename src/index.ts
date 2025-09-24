#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { TaskManager } from './database.js';
import { SimpleSQLiteTaskManager } from './simple-sqlite.js';
import { migrateJSONToSQLite } from './migrate.js';
import {
  CreateTaskRequest,
  UpdateTaskRequest,
  CreateGroupRequest,
  CreateStatusRequest,
  AddTaskReferenceRequest,
  TaskFilter,
  BulkCreateTasksRequest,
  BulkUpdateTasksRequest,
  BulkStatusChangeRequest
} from './types.js';

// Determine which database to use based on environment variable or automatic migration
const USE_SQLITE = process.env.MCP_TASK_USE_SQLITE !== 'false'; // Default to SQLite

let taskManager: TaskManager | SimpleSQLiteTaskManager;

const server = new Server(
  {
    name: 'mcp-task',
    version: '1.0.0',
    description: 'Advanced task management server with groups, custom statuses, and AI integration'
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

const tools: Tool[] = [
  {
    name: 'create_task',
    description: 'Create a new task with optional group, status, and metadata. AI should use this to track user requests and break down complex work into manageable tasks.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Task title (required)' },
        description: { type: 'string', description: 'Detailed description in markdown format' },
        summary: { type: 'string', description: 'Brief summary of the task' },
        statusId: { type: 'string', description: 'Status ID (defaults to default status)' },
        groupId: { type: 'string', description: 'Group ID to organize related tasks' },
        priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'], description: 'Task priority' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Tags for categorization' },
        assignee: { type: 'string', description: 'Person assigned to the task' },
        dueDate: { type: 'string', format: 'date-time', description: 'Due date in ISO format' },
        estimatedHours: { type: 'number', description: 'Estimated hours to complete' }
      },
      required: ['title']
    }
  },
  {
    name: 'update_task',
    description: 'Update an existing task. Use this to change status, add progress notes, update estimates, etc. Status changes are automatically tracked with timestamps.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Task ID (required)' },
        title: { type: 'string', description: 'Updated title' },
        description: { type: 'string', description: 'Updated description in markdown' },
        summary: { type: 'string', description: 'Updated summary' },
        statusId: { type: 'string', description: 'New status ID - changes are tracked' },
        groupId: { type: 'string', description: 'Move to different group' },
        priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'], description: 'Updated priority' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Updated tags' },
        assignee: { type: 'string', description: 'Updated assignee' },
        dueDate: { type: 'string', format: 'date-time', description: 'Updated due date' },
        estimatedHours: { type: 'number', description: 'Updated time estimate' },
        actualHours: { type: 'number', description: 'Actual time spent' }
      },
      required: ['id']
    }
  },
  {
    name: 'get_task',
    description: 'Get detailed information about a specific task including its history, references, and metadata.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Task ID' }
      },
      required: ['id']
    }
  },
  {
    name: 'list_tasks',
    description: 'List tasks with optional filtering. AI should use this to understand current workload, find related tasks, and provide context-aware assistance.',
    inputSchema: {
      type: 'object',
      properties: {
        statusIds: { type: 'array', items: { type: 'string' }, description: 'Filter by status IDs' },
        groupIds: { type: 'array', items: { type: 'string' }, description: 'Filter by group IDs' },
        assignees: { type: 'array', items: { type: 'string' }, description: 'Filter by assignees' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Filter by tags' },
        priorities: { type: 'array', items: { type: 'string' }, description: 'Filter by priorities' },
        search: { type: 'string', description: 'Search in title, description, and summary' },
        dueBefore: { type: 'string', format: 'date-time', description: 'Due before this date' },
        dueAfter: { type: 'string', format: 'date-time', description: 'Due after this date' }
      }
    }
  },
  {
    name: 'delete_task',
    description: 'Delete a task and remove all references to it from other tasks.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Task ID' }
      },
      required: ['id']
    }
  },
  {
    name: 'create_group',
    description: 'Create a new task group for organizing related tasks (e.g., projects, areas, etc.).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Group name' },
        description: { type: 'string', description: 'Group description' },
        color: { type: 'string', description: 'Hex color code for visual identification' }
      },
      required: ['name']
    }
  },
  {
    name: 'list_groups',
    description: 'List all task groups with their metadata.',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'delete_group',
    description: 'Delete a group. Tasks in the group will be ungrouped but not deleted.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Group ID' }
      },
      required: ['id']
    }
  },
  {
    name: 'create_status',
    description: 'Create a custom task status with optional color and description.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Status name' },
        color: { type: 'string', description: 'Hex color code' },
        description: { type: 'string', description: 'Status description' },
        isDefault: { type: 'boolean', description: 'Make this the default status for new tasks' }
      },
      required: ['name']
    }
  },
  {
    name: 'list_statuses',
    description: 'List all available task statuses.',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'delete_status',
    description: 'Delete a custom status. Cannot delete default status or statuses in use.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Status ID' }
      },
      required: ['id']
    }
  },
  {
    name: 'add_task_reference',
    description: 'Create a reference between two tasks (blocks, blocked-by, relates-to, etc.). Use this to model task dependencies and relationships.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Source task ID' },
        referencedTaskId: { type: 'string', description: 'Target task ID' },
        type: {
          type: 'string',
          enum: ['blocks', 'blocked-by', 'relates-to', 'duplicates', 'child-of', 'parent-of'],
          description: 'Type of relationship'
        },
        description: { type: 'string', description: 'Optional description of the relationship' }
      },
      required: ['taskId', 'referencedTaskId', 'type']
    }
  },
  {
    name: 'remove_task_reference',
    description: 'Remove a reference between two tasks.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Source task ID' },
        referencedTaskId: { type: 'string', description: 'Target task ID' },
        type: { type: 'string', description: 'Reference type to remove' }
      },
      required: ['taskId', 'referencedTaskId', 'type']
    }
  },
  {
    name: 'get_task_references',
    description: 'Get all incoming and outgoing references for a task to understand dependencies.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task ID' }
      },
      required: ['taskId']
    }
  },
  {
    name: 'bulk_create_tasks',
    description: 'Create multiple tasks at once with shared properties. Ideal for breaking down large projects or importing task lists.',
    inputSchema: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Task title' },
              description: { type: 'string', description: 'Task description in markdown' },
              summary: { type: 'string', description: 'Brief summary' },
              statusId: { type: 'string', description: 'Specific status for this task' },
              groupId: { type: 'string', description: 'Specific group for this task' },
              priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
              tags: { type: 'array', items: { type: 'string' } },
              assignee: { type: 'string', description: 'Specific assignee for this task' },
              dueDate: { type: 'string', format: 'date-time' },
              estimatedHours: { type: 'number' }
            },
            required: ['title']
          },
          description: 'Array of tasks to create'
        },
        groupId: { type: 'string', description: 'Default group ID for all tasks' },
        statusId: { type: 'string', description: 'Default status ID for all tasks' },
        assignee: { type: 'string', description: 'Default assignee for all tasks' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Default tags for all tasks' }
      },
      required: ['tasks']
    }
  },
  {
    name: 'bulk_update_tasks',
    description: 'Update multiple tasks simultaneously with the same changes. Useful for batch operations like changing assignees or priorities.',
    inputSchema: {
      type: 'object',
      properties: {
        taskIds: { type: 'array', items: { type: 'string' }, description: 'Array of task IDs to update' },
        updates: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
            summary: { type: 'string' },
            statusId: { type: 'string' },
            groupId: { type: 'string' },
            priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
            tags: { type: 'array', items: { type: 'string' } },
            assignee: { type: 'string' },
            dueDate: { type: 'string', format: 'date-time' },
            estimatedHours: { type: 'number' },
            actualHours: { type: 'number' }
          },
          description: 'Updates to apply to all specified tasks'
        }
      },
      required: ['taskIds', 'updates']
    }
  },
  {
    name: 'bulk_change_status',
    description: 'Change the status of multiple tasks at once with optional note. Perfect for workflow transitions.',
    inputSchema: {
      type: 'object',
      properties: {
        taskIds: { type: 'array', items: { type: 'string' }, description: 'Array of task IDs to update' },
        statusId: { type: 'string', description: 'New status ID for all tasks' },
        note: { type: 'string', description: 'Optional note for the status change' }
      },
      required: ['taskIds', 'statusId']
    }
  }
];

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return { tools };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case 'create_task': {
        const task = await taskManager.createTask(args as unknown as CreateTaskRequest);
        return {
          content: [
            {
              type: 'text',
              text: `Task created successfully:\n\n**${task.title}** (ID: ${task.id})\n${task.description ? `\n${task.description}` : ''}\n\nStatus: ${task.statusId}\nCreated: ${task.createdAt}`
            }
          ]
        };
      }

      case 'update_task': {
        const task = await taskManager.updateTask(args as unknown as UpdateTaskRequest);
        return {
          content: [
            {
              type: 'text',
              text: `Task updated successfully:\n\n**${task.title}** (ID: ${task.id})\nStatus: ${task.statusId}\nLast updated: ${task.updatedAt}`
            }
          ]
        };
      }

      case 'get_task': {
        const { id } = args as { id: string };
        const task = await taskManager.getTask(id);
        if (!task) {
          return {
            content: [{ type: 'text', text: `Task with ID ${id} not found.` }]
          };
        }

        const groups = await taskManager.getGroups();
        const statuses = await taskManager.getStatuses();
        const group = task.groupId ? groups.find(g => g.id === task.groupId) : null;
        const status = statuses.find(s => s.id === task.statusId);

        let details = `# ${task.title}\n\n`;
        details += `**ID:** ${task.id}\n`;
        details += `**Status:** ${status?.name || task.statusId}\n`;
        if (group) details += `**Group:** ${group.name}\n`;
        if (task.priority) details += `**Priority:** ${task.priority}\n`;
        if (task.assignee) details += `**Assignee:** ${task.assignee}\n`;
        if (task.dueDate) details += `**Due Date:** ${task.dueDate}\n`;
        if (task.estimatedHours) details += `**Estimated Hours:** ${task.estimatedHours}\n`;
        if (task.actualHours) details += `**Actual Hours:** ${task.actualHours}\n`;
        if (task.tags?.length) details += `**Tags:** ${task.tags.join(', ')}\n`;
        details += `**Created:** ${task.createdAt}\n`;
        details += `**Updated:** ${task.updatedAt}\n`;
        if (task.completedAt) details += `**Completed:** ${task.completedAt}\n`;

        if (task.description) {
          details += `\n## Description\n\n${task.description}\n`;
        }

        if (task.references.length > 0) {
          details += `\n## References\n\n`;
          for (const ref of task.references) {
            const refTask = await taskManager.getTask(ref.taskId);
            if (refTask) {
              details += `- **${ref.type}**: ${refTask.title} (${ref.taskId})\n`;
              if (ref.description) details += `  ${ref.description}\n`;
            }
          }
        }

        if (task.statusHistory.length > 1) {
          details += `\n## Status History\n\n`;
          const statusMap = new Map(statuses.map(s => [s.id, s.name]));
          for (const history of task.statusHistory.reverse()) {
            const fromStatus = history.fromStatusId ? statusMap.get(history.fromStatusId) : null;
            const toStatus = statusMap.get(history.toStatusId);
            details += `- **${history.timestamp}**: ${fromStatus ? `${fromStatus} → ` : ''}${toStatus}\n`;
            if (history.note) details += `  ${history.note}\n`;
          }
        }

        return {
          content: [{ type: 'text', text: details }]
        };
      }

      case 'list_tasks': {
        const filter = args as unknown as TaskFilter;
        const tasks = await taskManager.getTasks(filter);
        const groups = await taskManager.getGroups();
        const statuses = await taskManager.getStatuses();

        if (tasks.length === 0) {
          return {
            content: [{ type: 'text', text: 'No tasks found matching the criteria.' }]
          };
        }

        const groupMap = new Map(groups.map(g => [g.id, g.name]));
        const statusMap = new Map(statuses.map(s => [s.id, s.name]));

        let result = `# Tasks (${tasks.length} found)\n\n`;

        for (const task of tasks) {
          const group = task.groupId ? groupMap.get(task.groupId) : null;
          const status = statusMap.get(task.statusId);

          result += `## ${task.title}\n`;
          result += `**ID:** ${task.id} | **Status:** ${status} | **Priority:** ${task.priority || 'none'}`;
          if (group) result += ` | **Group:** ${group}`;
          if (task.assignee) result += ` | **Assignee:** ${task.assignee}`;
          result += `\n`;

          if (task.summary) {
            result += `${task.summary}\n`;
          }

          if (task.dueDate) {
            result += `*Due: ${task.dueDate}*\n`;
          }

          result += `\n`;
        }

        return {
          content: [{ type: 'text', text: result }]
        };
      }

      case 'delete_task': {
        const { id } = args as { id: string };
        const deleted = await taskManager.deleteTask(id);
        return {
          content: [
            {
              type: 'text',
              text: deleted ? `Task ${id} deleted successfully.` : `Task ${id} not found.`
            }
          ]
        };
      }

      case 'create_group': {
        const group = await taskManager.createGroup(args as unknown as CreateGroupRequest);
        return {
          content: [
            {
              type: 'text',
              text: `Group created successfully:\n\n**${group.name}** (ID: ${group.id})\n${group.description || ''}`
            }
          ]
        };
      }

      case 'list_groups': {
        const groups = await taskManager.getGroups();
        if (groups.length === 0) {
          return {
            content: [{ type: 'text', text: 'No groups found.' }]
          };
        }

        let result = `# Groups (${groups.length})\n\n`;
        for (const group of groups) {
          result += `## ${group.name}\n`;
          result += `**ID:** ${group.id}\n`;
          if (group.description) result += `${group.description}\n`;
          if (group.color) result += `**Color:** ${group.color}\n`;
          result += `**Created:** ${group.createdAt}\n\n`;
        }

        return {
          content: [{ type: 'text', text: result }]
        };
      }

      case 'delete_group': {
        const { id } = args as { id: string };
        const deleted = await taskManager.deleteGroup(id);
        return {
          content: [
            {
              type: 'text',
              text: deleted ? `Group ${id} deleted successfully.` : `Group ${id} not found.`
            }
          ]
        };
      }

      case 'create_status': {
        const status = await taskManager.createStatus(args as unknown as CreateStatusRequest);
        return {
          content: [
            {
              type: 'text',
              text: `Status created successfully:\n\n**${status.name}** (ID: ${status.id})\n${status.description || ''}`
            }
          ]
        };
      }

      case 'list_statuses': {
        const statuses = await taskManager.getStatuses();
        let result = `# Statuses (${statuses.length})\n\n`;

        for (const status of statuses) {
          result += `## ${status.name}${status.isDefault ? ' (Default)' : ''}\n`;
          result += `**ID:** ${status.id}\n`;
          if (status.description) result += `${status.description}\n`;
          if (status.color) result += `**Color:** ${status.color}\n`;
          result += `**Created:** ${status.createdAt}\n\n`;
        }

        return {
          content: [{ type: 'text', text: result }]
        };
      }

      case 'delete_status': {
        const { id } = args as { id: string };
        try {
          const deleted = await taskManager.deleteStatus(id);
          return {
            content: [
              {
                type: 'text',
                text: deleted ? `Status ${id} deleted successfully.` : `Status ${id} not found.`
              }
            ]
          };
        } catch (error) {
          return {
            content: [{ type: 'text', text: `Error: ${(error as Error).message}` }]
          };
        }
      }

      case 'add_task_reference': {
        const task = await taskManager.addTaskReference(args as unknown as AddTaskReferenceRequest);
        return {
          content: [
            {
              type: 'text',
              text: `Reference added successfully to task: ${task.title}`
            }
          ]
        };
      }

      case 'remove_task_reference': {
        const { taskId, referencedTaskId, type } = args as { taskId: string, referencedTaskId: string, type: string };
        const task = await taskManager.removeTaskReference(taskId, referencedTaskId, type);
        return {
          content: [
            {
              type: 'text',
              text: `Reference removed successfully from task: ${task.title}`
            }
          ]
        };
      }

      case 'get_task_references': {
        const { taskId } = args as { taskId: string };
        const { outgoing, incoming } = await taskManager.getTaskReferences(taskId);

        let result = `# Task References for ${taskId}\n\n`;

        if (outgoing.length > 0) {
          result += `## Outgoing References\n\n`;
          const task = await taskManager.getTask(taskId);
          if (task) {
            for (const ref of task.references) {
              const refTask = outgoing.find(t => t.id === ref.taskId);
              if (refTask) {
                result += `- **${ref.type}**: ${refTask.title} (${refTask.id})\n`;
                if (ref.description) result += `  ${ref.description}\n`;
              }
            }
          }
          result += `\n`;
        }

        if (incoming.length > 0) {
          result += `## Incoming References\n\n`;
          for (const task of incoming) {
            const refs = task.references.filter(r => r.taskId === taskId);
            for (const ref of refs) {
              result += `- **${ref.type}**: ${task.title} (${task.id})\n`;
              if (ref.description) result += `  ${ref.description}\n`;
            }
          }
        }

        if (outgoing.length === 0 && incoming.length === 0) {
          result += `No references found for this task.\n`;
        }

        return {
          content: [{ type: 'text', text: result }]
        };
      }

      case 'bulk_create_tasks': {
        const result = await taskManager.bulkCreateTasks(args as unknown as BulkCreateTasksRequest);
        let response = `# Bulk Task Creation Results\n\n`;
        response += `**Created:** ${result.processedCount}/${result.totalCount} tasks\n`;
        response += `**Success:** ${result.success ? 'Yes' : 'No'}\n\n`;

        if (result.tasks.length > 0) {
          response += `## Created Tasks\n\n`;
          for (const task of result.tasks) {
            response += `- **${task.title}** (ID: ${task.id})\n`;
          }
          response += `\n`;
        }

        if (result.errors.length > 0) {
          response += `## Errors\n\n`;
          for (const error of result.errors) {
            response += `- ${error.error}\n`;
          }
        }

        return {
          content: [{ type: 'text', text: response }]
        };
      }

      case 'bulk_update_tasks': {
        const result = await taskManager.bulkUpdateTasks(args as unknown as BulkUpdateTasksRequest);
        let response = `# Bulk Task Update Results\n\n`;
        response += `**Updated:** ${result.processedCount}/${result.totalCount} tasks\n`;
        response += `**Success:** ${result.success ? 'Yes' : 'No'}\n\n`;

        if (result.tasks.length > 0) {
          response += `## Updated Tasks\n\n`;
          for (const task of result.tasks) {
            response += `- **${task.title}** (ID: ${task.id}) - Status: ${task.statusId}\n`;
          }
          response += `\n`;
        }

        if (result.errors.length > 0) {
          response += `## Errors\n\n`;
          for (const error of result.errors) {
            response += `- ${error.taskId ? `Task ${error.taskId}: ` : ''}${error.error}\n`;
          }
        }

        return {
          content: [{ type: 'text', text: response }]
        };
      }

      case 'bulk_change_status': {
        const result = await taskManager.bulkChangeStatus(args as unknown as BulkStatusChangeRequest);
        let response = `# Bulk Status Change Results\n\n`;
        response += `**Updated:** ${result.processedCount}/${result.totalCount} tasks\n`;
        response += `**Success:** ${result.success ? 'Yes' : 'No'}\n\n`;

        if (result.tasks.length > 0) {
          response += `## Updated Tasks\n\n`;
          for (const task of result.tasks) {
            response += `- **${task.title}** (ID: ${task.id}) - New Status: ${task.statusId}\n`;
          }
          response += `\n`;
        }

        if (result.errors.length > 0) {
          response += `## Errors\n\n`;
          for (const error of result.errors) {
            response += `- ${error.taskId ? `Task ${error.taskId}: ` : ''}${error.error}\n`;
          }
        }

        return {
          content: [{ type: 'text', text: response }]
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${(error as Error).message}`
        }
      ],
      isError: true
    };
  }
});

async function main() {
  // Initialize database silently for MCP protocol compatibility
  if (USE_SQLITE) {
    taskManager = new SimpleSQLiteTaskManager();

    // Attempt migration from JSON if needed
    try {
      await migrateJSONToSQLite();
    } catch (error) {
      // Silent migration - log to file if needed for debugging
    }

    await (taskManager as SimpleSQLiteTaskManager).initialize();
  } else {
    taskManager = new TaskManager();
    await (taskManager as TaskManager).load();
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  process.exit(1);
});