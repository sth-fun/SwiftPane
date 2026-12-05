use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

pub struct PluginBulkhead {
    exec_active: Mutex<usize>,
    exec_cv: Condvar,
    max_exec: usize,
    io_active: Mutex<usize>,
    io_cv: Condvar,
    max_io: usize,
}

impl Default for PluginBulkhead {
    fn default() -> Self {
        Self::with_limits(2, 4)
    }
}

impl PluginBulkhead {
    pub fn with_limits(max_exec: usize, max_io: usize) -> Self {
        Self {
            exec_active: Mutex::new(0),
            exec_cv: Condvar::new(),
            max_exec: max_exec.max(1),
            io_active: Mutex::new(0),
            io_cv: Condvar::new(),
            max_io: max_io.max(1),
        }
    }

    fn acquire_slot<'a>(
        active: &'a Mutex<usize>,
        cv: &'a Condvar,
        limit: usize,
        wait_timeout: Duration,
        busy_msg: &'static str,
    ) -> Result<(), String> {
        let deadline = Instant::now() + wait_timeout;
        let mut guard = active
            .lock()
            .map_err(|_| "Plugin bulkhead lock poisoned".to_string())?;
        while *guard >= limit {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(busy_msg.to_string());
            }
            let (next_guard, wait_res) = cv
                .wait_timeout(guard, remaining)
                .map_err(|_| "Plugin bulkhead lock poisoned".to_string())?;
            guard = next_guard;
            if wait_res.timed_out() && *guard >= limit {
                return Err(busy_msg.to_string());
            }
        }
        *guard += 1;
        Ok(())
    }

    pub fn acquire_exec(&self, wait_timeout: Duration) -> Result<ExecPermit<'_>, String> {
        Self::acquire_slot(
            &self.exec_active,
            &self.exec_cv,
            self.max_exec,
            wait_timeout,
            "Too many concurrent plugin commands running",
        )?;
        Ok(ExecPermit { bulkhead: self })
    }

    pub fn acquire_io(&self, wait_timeout: Duration) -> Result<IoPermit<'_>, String> {
        Self::acquire_slot(
            &self.io_active,
            &self.io_cv,
            self.max_io,
            wait_timeout,
            "Too many concurrent plugin I/O operations running",
        )?;
        Ok(IoPermit { bulkhead: self })
    }
}

pub struct ExecPermit<'a> {
    bulkhead: &'a PluginBulkhead,
}

impl Drop for ExecPermit<'_> {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.bulkhead.exec_active.lock() {
            *guard = guard.saturating_sub(1);
            self.bulkhead.exec_cv.notify_one();
        }
    }
}

pub struct IoPermit<'a> {
    bulkhead: &'a PluginBulkhead,
}

impl Drop for IoPermit<'_> {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.bulkhead.io_active.lock() {
            *guard = guard.saturating_sub(1);
            self.bulkhead.io_cv.notify_one();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::PluginBulkhead;
    use std::time::Duration;

    #[test]
    fn bulkhead_limits_concurrent_exec_and_io_independently() {
        let bulkhead = PluginBulkhead::with_limits(1, 2);
        let permit = bulkhead.acquire_exec(Duration::from_millis(50)).unwrap();
        assert!(bulkhead.acquire_exec(Duration::from_millis(20)).is_err());

        let io1 = bulkhead.acquire_io(Duration::from_millis(50)).unwrap();
        let io2 = bulkhead.acquire_io(Duration::from_millis(50)).unwrap();
        assert!(bulkhead.acquire_io(Duration::from_millis(20)).is_err());

        drop(permit);
        assert!(bulkhead.acquire_exec(Duration::from_millis(50)).is_ok());

        drop(io1);
        assert!(bulkhead.acquire_io(Duration::from_millis(50)).is_ok());
        drop(io2);
    }
}
