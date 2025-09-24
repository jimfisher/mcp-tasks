export interface TaskStatus {
  id: string;
  name: string;
  color?: string;
  description?: string;
  isDefault?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TaskGroup {
  id: string;
  name: string;
  description?: string;
  color?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskReference {
  taskId: string;
  type: 'blocks' | 'blocked-by' | 'relates-to' | 'duplicates' | 'child-of' | 'parent-of';
  description?: string;
  createdAt: string;
}

export interface TaskStatusHistory {
  fromStatusId?: string;
  toStatusId: string;
  timestamp: string;
  note?: string;
}

export interface Task {
  id: string;
  title: string;
  description?: string;
  summary?: string;
  statusId: string;
  groupId?: string;
  priority?: 'low' | 'medium' | 'high' | 'urgent';
  tags?: string[];
  assignee?: string;
  dueDate?: string;
  estimatedHours?: number;
  actualHours?: number;
  references: TaskReference[];
  statusHistory: TaskStatusHistory[];
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface TaskFilter {
  statusIds?: string[];
  groupIds?: string[];
  assignees?: string[];
  tags?: string[];
  priorities?: string[];
  dueBefore?: string;
  dueAfter?: string;
  createdBefore?: string;
  createdAfter?: string;
  search?: string;
}

export interface TaskDatabase {
  tasks: Task[];
  groups: TaskGroup[];
  statuses: TaskStatus[];
  lastUpdated: string;
  version: string;
}

export interface CreateTaskRequest {
  title: string;
  description?: string;
  summary?: string;
  statusId?: string;
  groupId?: string;
  priority?: 'low' | 'medium' | 'high' | 'urgent';
  tags?: string[];
  assignee?: string;
  dueDate?: string;
  estimatedHours?: number;
}

export interface UpdateTaskRequest {
  id: string;
  title?: string;
  description?: string;
  summary?: string;
  statusId?: string;
  groupId?: string;
  priority?: 'low' | 'medium' | 'high' | 'urgent';
  tags?: string[];
  assignee?: string;
  dueDate?: string;
  estimatedHours?: number;
  actualHours?: number;
}

export interface CreateGroupRequest {
  name: string;
  description?: string;
  color?: string;
}

export interface CreateStatusRequest {
  name: string;
  color?: string;
  description?: string;
  isDefault?: boolean;
}

export interface AddTaskReferenceRequest {
  taskId: string;
  referencedTaskId: string;
  type: 'blocks' | 'blocked-by' | 'relates-to' | 'duplicates' | 'child-of' | 'parent-of';
  description?: string;
}

export interface BulkCreateTasksRequest {
  tasks: CreateTaskRequest[];
  groupId?: string;
  statusId?: string;
  assignee?: string;
  tags?: string[];
}

export interface BulkUpdateTasksRequest {
  taskIds: string[];
  updates: Omit<UpdateTaskRequest, 'id'>;
}

export interface BulkStatusChangeRequest {
  taskIds: string[];
  statusId: string;
  note?: string;
}

export interface BulkOperationResult {
  success: boolean;
  processedCount: number;
  totalCount: number;
  errors: Array<{ taskId?: string; error: string }>;
  tasks: Task[];
}