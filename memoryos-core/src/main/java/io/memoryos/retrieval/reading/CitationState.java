package io.memoryos.retrieval.reading;

/** What the passages a Chat citation reader serves say of the cited passage. */
public enum CitationState {
    /** The cited generation is served and the passage at the cited ordinal is the cited text. */
    CITED,
    /** The cited generation is served, but the passage at the cited ordinal is not known to be the cited text. */
    UNCONFIRMED,
    /** Another generation of the document is served than the one cited. */
    DOCUMENT_CHANGED
}
