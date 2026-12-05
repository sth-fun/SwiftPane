use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

pub struct PluginBulkhead {
    exec_active: Mutex<usize>,
    exec_cv: Condvar,
    max_exec: usize,
}

impl Default for PluginBulkhead {
    fn default() -> Self {
        Self::new(2)
    }
}

impl PluginBulkhead {
    pub fn new(max_exec: usize) -> Self {
        Self {
            exec_active: Mutex::new(0),
            exec_cv: Condvar::new(),
            max_exec: max_exec.max(1),
        }
    }

    pub fn acquire_exec(&self, wait_timeout: Duration) -> Result<ExecPermit<'_>, String> {
        let deadline = Instant::now() + wait_timeout;
        let mut guard = self
            .exec_active
            .lock()
            .map_err(|_| "Plugin bulkhead lock poisoned".to_string())?;
        while *guard >= self.max_exec {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err("Too many concurrent plugin commands running".to_string());
            }
            let (next_guard, wait_res) = self
                .exec_cv
                .wait_timeout(guard, remaining)
                .map_err(|_| "Plugin bulkhead lock poisoned".to_string())?;
            guard = next_guard;
            if wait_res.timed_out() && *guard >= self.max_exec {
                return Err("Too many concurrent plugin commands running".to_string());
            }
        }
        *guard += 1;
        Ok(ExecPermit { bulkhead: self })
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

#[cfg(test)]
mod tests {
    use super::PluginBulkhead;
    use std::time::Duration;

    #[test]
    fn bulkhead_limits_concurrent_exec_and_releases_on_drop() {
        let bulkhead = PluginBulkhead::new(1);
        let permit = bulkhead.acquire_exec(Duration::from_millis(50)).unwrap();
        assert!(bulkhead.acquire_exec(Duration::from_millis(20)).is_err());
        drop(permit);
        assert!(bulkhead.acquire_exec(Duration::from_millis(50)).is_ok());
    }
}
