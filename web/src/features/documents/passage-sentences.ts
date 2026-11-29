import { useQuery } from "@tanstack/react-query";
import { readSearchPassageSentences } from "@/lib/hey-api/sdk.gen";

const NONE: readonly string[] = [];

/**
 * The sentences of a Search citation's matching passage closest in meaning to the question, for a passage that
 * holds none of its words: the reader marks them lightly instead of filling the whole passage. Asked for only by
 * the Search reader, for a match by meaning, and read once per passage and question, since a generation never
 * changes. An answer that fails or finds nothing leaves the passage's light fill.
 */
export function usePassageSentences({
  documentId,
  generation,
  ordinal,
  query,
  enabled,
}: {
  documentId: string;
  generation: string;
  ordinal: number | undefined;
  query: string;
  enabled: boolean;
}): readonly string[] {
  const asked = enabled && ordinal !== undefined && query.trim().length > 0;
  const answer = useQuery({
    queryKey: ["readSearchPassageSentences", documentId, generation, ordinal, query.trim()],
    queryFn: async ({ signal }) => {
      const { data } = await readSearchPassageSentences({
        path: { documentId, ordinal: ordinal ?? 0 },
        body: { generation, query: query.trim() },
        signal,
      });
      return data.sentences.map((sentence) => sentence.text).filter((text) => text.trim());
    },
    enabled: asked,
    retry: false,
    staleTime: Infinity,
  });
  return asked && answer.data ? answer.data : NONE;
}
