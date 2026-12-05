/**
 * Composition root.
 *
 * Route handlers never construct a Supabase client or an embedder directly;
 * they ask for the ports. Two consequences that matter:
 *   - tests can substitute an in-memory repository with zero mocking machinery
 *   - swapping the vector store later is a change in this file only
 */
import { createSupabaseServerClient } from '../supabase/server';
import { createSupabaseIdeaRepository } from '../data/supabaseIdeaRepository';
import { getEmbedder } from '../ai';
import type { Embedder, IdeaRepository } from '../../domain/ports';

export interface Services {
  ideas: IdeaRepository;
  embedder: Embedder;
}

export async function getServices(): Promise<Services> {
  const supabase = await createSupabaseServerClient();
  return {
    ideas: createSupabaseIdeaRepository(supabase),
    embedder: getEmbedder(),
  };
}
