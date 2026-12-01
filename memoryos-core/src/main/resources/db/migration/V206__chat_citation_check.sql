-- #1006: after an answer, a task model decides which segments of the passages the answering model read support each
-- cited statement, so a citation highlights only its evidence. As every task does since V121, it starts with the
-- Tenant's Chat model.
ALTER TABLE model_flow_default DROP CONSTRAINT model_flow_default_flow_check;
ALTER TABLE model_flow_default ADD CONSTRAINT model_flow_default_flow_check
    CHECK (flow IN ('CHAT_NAMING', 'MEETING_MINUTES', 'MEETING_CORRECTION', 'CHAT_GUARDRAIL', 'CHAT_COMPACTION',
        'AGENT_BUILDER', 'CHAT_CITATION_CHECK'));
INSERT INTO model_flow_default(tenant_id, flow, model_configuration_id)
SELECT tenant_id, 'CHAT_CITATION_CHECK', model_configuration_id FROM chat_model_default
ON CONFLICT DO NOTHING;

-- The check is recorded as its own usage flow, so Chat counts each turn once. Existing rows satisfy the wider check;
-- NOT VALID avoids scanning the table under this lock, and every new row is checked.
ALTER TABLE ai_usage DROP CONSTRAINT ai_usage_flow_check;
ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_flow_check
    CHECK (flow IN ('CHAT', 'CHAT_NAMING', 'CHAT_GUARDRAIL', 'CHAT_COMPACTION', 'CHAT_FOLLOW_UPS', 'CHAT_CITATION_CHECK',
        'AGENT_BUILDER', 'DEEP_RESEARCH', 'EMBEDDING_QUERY', 'EMBEDDING_INDEXING', 'IMAGE_GENERATION', 'IMAGE_EDIT',
        'SPEECH_TO_TEXT', 'TEXT_TO_SPEECH', 'MEETING_MINUTES', 'MEETING_CORRECTION', 'OCR')) NOT VALID;

-- One check per answer: which segments support each [n] occurrence. It holds ids, offsets and passage fingerprints,
-- never document text, so a conversation keeps no content its reader may lose access to. A row is written CHECKING
-- before the answer's stream finishes and settled once (CHECKED or FAILED); a CHECKING row past its deadline reads as
-- failed, so a check lost with its process never stays "checking".
CREATE TABLE chat_citation_check (
    message_id UUID PRIMARY KEY REFERENCES chat_message(id) ON DELETE CASCADE,
    tenant_id UUID NOT NULL,
    status VARCHAR(16) NOT NULL CHECK (status IN ('CHECKING', 'CHECKED', 'FAILED')),
    reason VARCHAR(16) CHECK (reason IN ('LIMIT', 'BUDGET', 'UNREADABLE', 'MODEL', 'REFUSED', 'INTERRUPTED')),
    deadline_at TIMESTAMPTZ NOT NULL,
    result JSONB,
    model_configuration_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMPTZ,
    CHECK ((status = 'CHECKED') = (result IS NOT NULL)),
    CHECK ((status = 'FAILED') = (reason IS NOT NULL)),
    CHECK ((status = 'CHECKING') = (finished_at IS NULL)),
    CHECK (result IS NULL OR octet_length(result::text) <= 1048576)
);
