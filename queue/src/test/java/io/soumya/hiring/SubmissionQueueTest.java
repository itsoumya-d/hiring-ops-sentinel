package io.soumya.hiring;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Random;
import org.junit.jupiter.api.Test;

class SubmissionQueueTest {

    @Test
    void normalCaseKeepsFifoOrder() {
        SubmissionQueue<String> queue = new SubmissionQueue<>(3);
        assertTrue(queue.offer("a"));
        assertTrue(queue.offer("b"));
        assertTrue(queue.offer("c"));
        assertEquals("a", queue.poll());
        assertEquals("b", queue.poll());
        assertEquals(2, queue.polledCount());
        assertEquals(3, queue.size() + 2);
    }

    @Test
    void emptyQueuePollsNullAndInvalidCapacityIsRejected() {
        SubmissionQueue<String> queue = new SubmissionQueue<>(1);
        assertNull(queue.poll());
        assertEquals(0, queue.polledCount());
        IllegalArgumentException error = assertThrows(IllegalArgumentException.class, () -> new SubmissionQueue<>(0));
        assertTrue(error.getMessage().contains("Next:"));
    }

    @Test
    void malformedInputNullItemAndNegativeDrainRejected() {
        SubmissionQueue<String> queue = new SubmissionQueue<>(2);
        assertThrows(NullPointerException.class, () -> queue.offer(null));
        assertThrows(IllegalArgumentException.class, () -> queue.drain(-1));
        assertEquals(0, queue.acceptedCount());
    }

    @Test
    void boundaryFullQueueDropsExactlyOldest() {
        SubmissionQueue<Integer> queue = new SubmissionQueue<>(2);
        assertTrue(queue.offer(1));
        assertTrue(queue.offer(2));
        assertFalse(queue.offer(3));
        assertEquals(2, queue.size());
        assertEquals(1, queue.droppedCount());
        assertEquals(List.of(2, 3), queue.drain(10));
        assertTrue(queue.drain(10).isEmpty());
    }

    @Test
    void drainIsBoundedByRequestedBatch() {
        SubmissionQueue<Integer> queue = new SubmissionQueue<>(5);
        for (int i = 0; i < 5; i++) {
            queue.offer(i);
        }
        assertEquals(List.of(0, 1), queue.drain(2));
        assertEquals(3, queue.size());
    }

    @Test
    void propertyConservationHoldsUnderRandomOperations() {
        SubmissionQueue<Integer> queue = new SubmissionQueue<>(4);
        Random random = new Random(42L);
        int next = 0;
        for (int step = 0; step < 2000; step++) {
            int roll = random.nextInt(3);
            if (roll == 0) {
                queue.offer(next++);
            } else if (roll == 1) {
                queue.poll();
            } else {
                queue.drain(random.nextInt(6));
            }
            assertTrue(queue.size() <= queue.capacity(), "size must never exceed capacity");
            assertEquals(
                queue.acceptedCount(),
                queue.polledCount() + queue.droppedCount() + queue.size(),
                "accepted == polled + dropped + size at step " + step);
        }
    }
}
