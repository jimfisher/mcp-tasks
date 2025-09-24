import { readFile } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { TaskManager } from './database.js';
import { SimpleSQLiteTaskManager } from './simple-sqlite.js';
import { TaskDatabase } from './types.js';

export async function migrateJSONToSQLite(jsonPath?: string, sqlitePath?: string): Promise<void> {
  const defaultJsonPath = jsonPath || path.join(process.env.HOME || process.cwd(), '.mcp-tasks.json');
  const defaultSqlitePath = sqlitePath || path.join(process.env.HOME || process.cwd(), '.mcp-tasks.sqlite');

  // Check if JSON file exists
  if (!existsSync(defaultJsonPath)) {
    const sqliteManager = new SimpleSQLiteTaskManager(defaultSqlitePath);
    await sqliteManager.initialize();
    return;
  }

  // Check if SQLite file already exists
  if (existsSync(defaultSqlitePath)) {
    return;
  }

  try {
    // Read JSON database
    const jsonData = await readFile(defaultJsonPath, 'utf-8');
    const data: TaskDatabase = JSON.parse(jsonData);

    // Initialize SQLite database
    const sqliteManager = new SimpleSQLiteTaskManager(defaultSqlitePath);
    await sqliteManager.initialize();

    // Migrate groups
    for (const group of data.groups) {
      await sqliteManager.createGroup({
        name: group.name,
        description: group.description,
        color: group.color
      });
    }

    // Migrate custom statuses (skip defaults as they're already created)
    const customStatuses = data.statuses.filter(s => !['todo', 'in-progress', 'done'].includes(s.id));
    for (const status of customStatuses) {
      await sqliteManager.createStatus({
        name: status.name,
        color: status.color,
        description: status.description,
        isDefault: status.isDefault
      });
    }

    // Migrate tasks (without references first)
    const taskIdMapping = new Map<string, string>();

    for (const task of data.tasks) {
      const newTask = await sqliteManager.createTask({
        title: task.title,
        description: task.description,
        summary: task.summary,
        statusId: task.statusId,
        groupId: task.groupId,
        priority: task.priority,
        tags: task.tags,
        assignee: task.assignee,
        dueDate: task.dueDate,
        estimatedHours: task.estimatedHours
      });
      taskIdMapping.set(task.id, newTask.id);
    }

    // Migrate task references
    for (const task of data.tasks) {
      const newTaskId = taskIdMapping.get(task.id);
      if (!newTaskId) continue;

      for (const reference of task.references) {
        const newReferencedTaskId = taskIdMapping.get(reference.taskId);
        if (!newReferencedTaskId) continue;

        try {
          await sqliteManager.addTaskReference({
            taskId: newTaskId,
            referencedTaskId: newReferencedTaskId,
            type: reference.type,
            description: reference.description
          });
        } catch (error) {
          // Silent error handling for migration
        }
      }
    }

  } catch (error) {
    throw error;
  }
}

// CLI usage
if (import.meta.url === `file://${process.argv[1]}`) {
  const jsonPath = process.argv[2];
  const sqlitePath = process.argv[3];

  migrateJSONToSQLite(jsonPath, sqlitePath)
    .then(() => {
      process.exit(0);
    })
    .catch((error) => {
      process.exit(1);
    });
}