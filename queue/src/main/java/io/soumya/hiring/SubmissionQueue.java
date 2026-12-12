package io.soumya.hiring;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/**
 * Bounded FIFO ingest queue for AI reading submissions.
 *
 * <p>There is no unbounded queue: {@link #offer(Object)} on a full queue evicts
 * the OLDEST item (drop-oldest) and says so by returning {@code false}, so a
 * burst can never grow memory without limit and the newest readings survive.
 * Counters keep the conservation property
 * {@code accepted == polled + dropped + size()} true at all times.
 */
public final class SubmissionQueue<T> {

    private final int capacity;
    private final ArrayDeque<T> items = new ArrayDeque<>();
    private long accepted;
    private long polled;
    private long dropped;

    public SubmissionQueue(int capacity) {
        if (capacity < 1) {
            throw new IllegalArgumentException(
                "capacity must be >= 1 (got " + capacity + "). Next: pass the queue limit, e.g. 100.");
        }
        this.capacity = capacity;
    }

    /** Enqueue an item; returns false when the oldest item had to be dropped. */
    public boolean offer(T item) {
        Objects.requireNonNull(item, "item must not be null");
        boolean noDrop = true;
        if (items.size() >= capacity) {
            items.pollFirst();
            dropped++;
            noDrop = false;
        }
        items.addLast(item);
        accepted++;
        return noDrop;
    }

    /** Remove and return the oldest item, or null when empty. */
    public T poll() {
        T item = items.pollFirst();
        if (item != null) {
            polled++;
        }
        return item;
    }

    /** Remove and return at most {@code max} oldest items. */
    public List<T> drain(int max) {
        if (max < 0) {
            throw new IllegalArgumentException("max must be >= 0 (got " + max + "). Next: pass the batch size.");
        }
        List<T> batch = new ArrayList<>();
        while (batch.size() < max && !items.isEmpty()) {
            batch.add(poll());
        }
        return batch;
    }

    public int size() {
        return items.size();
    }

    public int capacity() {
        return capacity;
    }

    public long acceptedCount() {
        return accepted;
    }

    public long polledCount() {
        return polled;
    }

    public long droppedCount() {
        return dropped;
    }
}
