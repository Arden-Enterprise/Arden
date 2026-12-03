ALTER TABLE arden.conversation_turn
    DROP CONSTRAINT ai_conversation_turn_status_check,
    ADD CONSTRAINT conversation_turn_status_check
        CHECK (status IN (
            'ANSWERED', 'INSUFFICIENT_EVIDENCE', 'CLARIFICATION_REQUIRED',
            'NEEDS_QUESTION', 'OUT_OF_SCOPE', 'NO_ELIGIBLE_SOURCE', 'NO_MATCH'
        ));
