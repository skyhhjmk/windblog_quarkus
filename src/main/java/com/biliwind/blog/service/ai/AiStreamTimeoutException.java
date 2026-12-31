package com.biliwind.blog.service.ai;

/**
 * Thrown when an AI streaming response stops delivering new chunks beyond the
 * configured idle timeout.
 */
public class AiStreamTimeoutException extends RuntimeException {

    public AiStreamTimeoutException(String message) {
        super(message);
    }

    public AiStreamTimeoutException(String message, Throwable cause) {
        super(message, cause);
    }
}
