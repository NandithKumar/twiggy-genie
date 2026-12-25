import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
// Single-owner aggregate. One conditional update commits order and clears cart.
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').unique(),
  password: text('password'),
  token: text('token').notNull().unique(),
  expires: integer('expires').notNull(),
  state: text('state').notNull(),
  rev: integer('rev').notNull().default(0),
});
