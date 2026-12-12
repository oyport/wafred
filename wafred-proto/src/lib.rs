/// Upper bound for a control-plane gRPC message. Large shared IP groups make
/// the default 4 MiB tonic limit too small for a complete SiteConfig.
pub const MAX_GRPC_MESSAGE_SIZE: usize = 64 * 1024 * 1024;

/// Generated gRPC code for WAFred control plane protocol
#[allow(clippy::all)]
#[allow(warnings)]
pub mod control_plane {
    tonic::include_proto!("wafred");
}

// Re-export commonly used types at crate root for convenience
pub use control_plane::*;

impl WafAutoBan {
    pub const RECOMMENDED: Self = Self {
        enabled: false,
        window_secs: 60,
        threshold: 5,
        duration_secs: 300,
    };

    pub const LEGACY: Self = Self {
        enabled: true,
        window_secs: 60,
        threshold: 1,
        duration_secs: 600,
    };

    pub fn is_valid(&self) -> bool {
        (1..=600).contains(&self.window_secs)
            && (1..=100).contains(&self.threshold)
            && (1..=86400).contains(&self.duration_secs)
    }

    pub fn is_legacy_behavior(&self) -> bool {
        self.enabled && self.threshold == 1 && self.duration_secs == 600
    }
}
