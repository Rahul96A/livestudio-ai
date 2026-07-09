# Kubernetes manifests

Production deployment for LiveStudio AI. Apply in order:

```bash
kubectl apply -f namespace.yaml
kubectl apply -f secrets.example.yaml   # after filling in real values
kubectl apply -f postgres.yaml
kubectl apply -f redis.yaml
kubectl apply -f web.yaml
kubectl apply -f realtime.yaml
kubectl apply -f sandbox-runtime.yaml
kubectl apply -f ingress.yaml
```

The sandbox-runtime requires access to a Docker daemon (or a rootless
alternative such as sysbox / gVisor) to launch per-project containers.
In a hardened cluster, run it as a DaemonSet on dedicated sandbox nodes
with the container runtime socket mounted, isolated from the control
plane by taints/tolerations and a restrictive NetworkPolicy.
