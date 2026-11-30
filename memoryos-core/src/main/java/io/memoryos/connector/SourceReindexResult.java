package io.memoryos.connector;

/**
 * What reindexing every file of a Source did: files queued for indexing again, files whose current version already
 * had queued or running indexing, and files the per-file Reindex would refuse (out of the current scope, excluded,
 * or read under another credential revision).
 */
public record SourceReindexResult(int queued, int alreadyQueued, int skipped) {
}
