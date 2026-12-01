import { generateReaderSummary } from "../shared/reader-summary-api";
import { useReaderOperation } from "./useReaderOperation";
export function useReaderSummary(options, access) {
    const operation = useReaderOperation(options, access, {
        label: "Summary", run: (config, _input, signal) => generateReaderSummary(config.platform, config.context, crypto.randomUUID(), signal),
    });
    return { ...operation, open: () => operation.open(undefined) };
}
