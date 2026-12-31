package com.biliwind.blog.service.ai;

/**
 * Thrown when a streaming translation response hits the model output length
 * limit or produces an incomplete/unparseable JSON payload so the chunking
 * engine can bisect the batch and retry.
 */
public class AiTranslationTruncatedException extends IllegalStateException {

    public AiTranslationTruncatedException(String message) {
        super(message);
    }

    public AiTranslationTruncatedException(String message, Throwable cause) {
        super(message, cause);
    }
}
