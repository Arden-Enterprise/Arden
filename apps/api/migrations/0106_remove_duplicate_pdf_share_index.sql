SET LOCAL lock_timeout = '5s';

-- The 0103 expression index enforces one active grant per PDF and recipient,
-- including grants tied to a legacy working version.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_index
        WHERE indexrelid = to_regclass('arden.uq_uploaded_pdf_share_active')
          AND indrelid = 'arden.direct_share'::regclass
          AND indisunique AND indisvalid
    ) THEN
        RAISE EXCEPTION 'Expected the valid PDF share unique index from migration 0103';
    END IF;
END;
$$;

DROP INDEX arden.uq_company_document_share_active;
