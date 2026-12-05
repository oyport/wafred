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
