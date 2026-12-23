import { Prisma } from '../generated/prisma/client.js';
import type {
  AuditLogModel,
  CategoryModel,
  EventModel,
  OutcomeModel,
} from '../generated/prisma/models.js';
import { HttpError } from './http/errors.js';

export type Db = Prisma.TransactionClient;
export type AuditEntry = Prisma.AuditLogUncheckedCreateInput;

export interface CategoryRepository {
  list(): Promise<CategoryModel[]>;
  findById(id: number): Promise<CategoryModel | null>;
  create(
    data: Pick<CategoryModel, 'name' | 'normalizedName' | 'description'>,
  ): Promise<CategoryModel>;
  update(
    id: number,
    data: Partial<
      Pick<
        CategoryModel,
        'name' | 'normalizedName' | 'description' | 'archivedAt'
      >
    >,
  ): Promise<CategoryModel>;
  countEvents(id: number): Promise<number>;
  delete(id: number): Promise<void>;
  deleteDrafts(id: number): Promise<EventModel[]>;
}

export interface AuditRepository {
  create(data: AuditEntry): Promise<AuditLogModel>;
  listByEvent(eventId: number): Promise<AuditLogModel[]>;
}

export interface EventRepository {
  list(
    where?: Prisma.EventWhereInput,
    take?: number,
    skip?: number,
    order?: 'published' | 'updated',
  ): Promise<EventModel[]>;
  count(where?: Prisma.EventWhereInput): Promise<number>;
  findById(id: number): Promise<EventModel | null>;
  create(data: Prisma.EventUncheckedCreateInput): Promise<EventModel>;
  update(
    id: number,
    data: Prisma.EventUncheckedUpdateInput,
  ): Promise<EventModel>;
  delete(id: number): Promise<void>;
}

export interface OutcomeRepository {
  list(eventId: number): Promise<OutcomeModel[]>;
  findById(id: number): Promise<OutcomeModel | null>;
  create(
    data: Pick<
      OutcomeModel,
      'eventId' | 'name' | 'normalizedName' | 'position'
    >,
  ): Promise<OutcomeModel>;
  update(
    id: number,
    data: Partial<Pick<OutcomeModel, 'name' | 'normalizedName' | 'position'>>,
  ): Promise<OutcomeModel>;
  delete(id: number): Promise<void>;
  shiftPositions(eventId: number, from: number, delta: number): Promise<void>;
}

export interface Repositories {
  categories: CategoryRepository;
  audit: AuditRepository;
  events: EventRepository;
  outcomes: OutcomeRepository;
}

const duplicate = (code: string, message: string) => (error: unknown) => {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  )
    throw new HttpError(409, code, message);
  throw error;
};

export function createRepositories(db: Db): Repositories {
  return {
    categories: {
      list: () => db.category.findMany({ orderBy: { id: 'asc' } }),
      findById: (id) => db.category.findUnique({ where: { id } }),
      create: (data) =>
        db.category
          .create({ data })
          .catch(
            duplicate(
              'CATEGORY_EXISTS',
              'Категория с таким названием уже существует.',
            ),
          ),
      update: (id, data) =>
        db.category
          .update({ where: { id }, data })
          .catch(
            duplicate(
              'CATEGORY_EXISTS',
              'Категория с таким названием уже существует.',
            ),
          ),
      countEvents: (id) => db.event.count({ where: { categoryId: id } }),
      delete: async (id) => {
        await db.category.delete({ where: { id } });
      },
      deleteDrafts: async (id) => {
        const drafts = await db.event.findMany({
          where: { categoryId: id, status: 'draft' },
        });
        if (drafts.length > 0)
          await db.event.deleteMany({
            where: { categoryId: id, status: 'draft' },
          });
        return drafts;
      },
    },
    audit: {
      create: (data) => db.auditLog.create({ data }),
      listByEvent: (eventId) =>
        db.auditLog.findMany({
          where: { targetType: 'event', targetId: eventId },
          orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        }),
    },
    events: {
      list: (where, take, skip, order) =>
        db.event.findMany({
          ...(where ? { where } : {}),
          ...(take !== undefined ? { take } : {}),
          ...(skip !== undefined ? { skip } : {}),
          orderBy:
            order === 'updated'
              ? [{ updatedAt: 'desc' }, { id: 'desc' }]
              : [{ publishedAt: 'desc' }, { id: 'desc' }],
        }),
      count: (where) => db.event.count(where ? { where } : undefined),
      findById: (id) => db.event.findUnique({ where: { id } }),
      create: (data) => db.event.create({ data }),
      update: (id, data) => db.event.update({ where: { id }, data }),
      delete: async (id) => {
        await db.event.delete({ where: { id } });
      },
    },
    outcomes: {
      list: (eventId) =>
        db.outcome.findMany({
          where: { eventId },
          orderBy: { position: 'asc' },
        }),
      findById: (id) => db.outcome.findUnique({ where: { id } }),
      create: (data) =>
        db.outcome
          .create({ data })
          .catch(duplicate('CONFLICT', 'Такой исход уже существует.')),
      update: (id, data) =>
        db.outcome
          .update({ where: { id }, data })
          .catch(duplicate('CONFLICT', 'Такой исход уже существует.')),
      delete: async (id) => {
        await db.outcome.delete({ where: { id } });
      },
      shiftPositions: async (eventId, from, delta) => {
        await db.$executeRaw`UPDATE app.outcomes SET position = position + ${delta} WHERE event_id = ${eventId} AND position >= ${from}`;
      },
    },
  };
}
