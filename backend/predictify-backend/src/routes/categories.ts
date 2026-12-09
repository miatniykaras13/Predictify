import type { FastifyInstance } from 'fastify';
import type { AccessControl } from '../access/access.js';
import {
  readCategoryId,
  readCreateCategory,
  readReason,
  readUpdateCategory,
} from '../categories/input.js';
import type { CategoriesService } from '../categories/service.js';

type CategoryParams = {
  categoryId: string;
};

type CategoryRouteDependencies = {
  access: AccessControl;
  categories: CategoriesService;
};

const jsonBodyLimit = 4096;

export async function categoryRoutes(
  app: FastifyInstance,
  dependencies: CategoryRouteDependencies,
) {
  const { access, categories } = dependencies;
  const adminOnly = { onRequest: access.requireAdmin };

  app.get('/categories', async () => ({
    items: categories.listPublic(),
  }));

  app.get('/admin/categories', adminOnly, async () => ({
    items: categories.listAll(),
  }));

  app.post(
    '/admin/categories',
    { ...adminOnly, bodyLimit: jsonBodyLimit },
    async (request, reply) => {
      const category = categories.create(readCreateCategory(request.body));
      return reply.code(201).send(category);
    },
  );

  app.patch<{ Params: CategoryParams }>(
    '/admin/categories/:categoryId',
    { ...adminOnly, bodyLimit: jsonBodyLimit },
    async (request) =>
      categories.update(
        readCategoryId(request.params.categoryId),
        readUpdateCategory(request.body),
      ),
  );

  app.post<{ Params: CategoryParams }>(
    '/admin/categories/:categoryId/archive',
    { ...adminOnly, bodyLimit: jsonBodyLimit },
    async (request) =>
      categories.archive(
        readCategoryId(request.params.categoryId),
        readReason(request.body),
      ),
  );

  app.post<{ Params: CategoryParams }>(
    '/admin/categories/:categoryId/restore',
    { ...adminOnly, bodyLimit: jsonBodyLimit },
    async (request) =>
      categories.restore(
        readCategoryId(request.params.categoryId),
        readReason(request.body),
      ),
  );

  app.delete<{ Params: CategoryParams }>(
    '/admin/categories/:categoryId',
    adminOnly,
    async (request, reply) => {
      categories.remove(readCategoryId(request.params.categoryId));
      return reply.code(204).send();
    },
  );
}
