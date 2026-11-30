import { api } from '@/lib/api/client';
import { db } from '@/lib/db/db';
import { SyncEngine } from './engine';

/** Instância única do motor de sincronização do app. */
export const syncEngine = new SyncEngine({ db, api });
