import { GcpEnvironment } from "@alchemy.run/gcp/Environment";
import * as Effect from "effect/Effect";

export const currentProject = GcpEnvironment.current.pipe(Effect.map((env) => env.project));

// User clusters need a registered on-prem admin cluster (fleet membership
// name).
export const bareMetalAdminMembership =
  process.env.GCP_TEST_GKEONPREM_BAREMETAL_ADMIN?.trim() || undefined;
export const vmwareAdminMembership =
  process.env.GCP_TEST_GKEONPREM_VMWARE_ADMIN?.trim() || undefined;
export const runBareMetalLifecycle = !!bareMetalAdminMembership;
export const runVmwareLifecycle = !!vmwareAdminMembership;

export const missingMembership = (projectId: string) =>
  `projects/${projectId}/locations/global/memberships/alchemy-missing-admin`;

export const missingBareMetalCluster = (projectId: string) =>
  `projects/${projectId}/locations/us-central1/bareMetalClusters/alchemy-missing-bmc`;

export const missingVmwareCluster = (projectId: string) =>
  `projects/${projectId}/locations/us-central1/vmwareClusters/alchemy-missing-vmc`;

export const bareMetalControlPlane = {
  controlPlaneNodePoolConfig: {
    nodePoolConfig: {
      nodeConfigs: [{ nodeIp: "<private:lan-ipv4>" }],
    },
  },
};

export const bareMetalStorage = {
  lvpShareConfig: {
    lvpConfig: {
      path: "<private:mount-path>",
      storageClass: "local-shared",
    },
    sharedPathPvCount: 5,
  },
  lvpNodeMountsConfig: {
    path: "<private:mount-path>",
    storageClass: "local-disks",
  },
};

export const bareMetalNetwork = {
  islandModeCidr: {
    serviceAddressCidrBlocks: ["10.96.0.0/12"],
    podAddressCidrBlocks: ["192.168.0.0/16"],
  },
};

export const bareMetalLoadBalancer = {
  vipConfig: {
    controlPlaneVip: "<private:lan-ipv4>",
    ingressVip: "<private:lan-ipv4>",
  },
  portConfig: { controlPlaneLoadBalancerPort: 443 },
  metalLbConfig: {
    addressPools: [{ pool: "pool-1", addresses: ["<private:lan-ipv4>-<private:lan-ipv4>"] }],
  },
};

export const vmwareControlPlane = {
  cpus: "4",
  memory: "8192",
  replicas: "1",
};

export const vmwareNetwork = {
  serviceAddressCidrBlocks: ["10.96.0.0/12"],
  podAddressCidrBlocks: ["192.168.0.0/16"],
  dhcpIpConfig: { enabled: true },
};

export const vmwareLoadBalancer = {
  vipConfig: {
    controlPlaneVip: "<private:lan-ipv4>",
    ingressVip: "<private:lan-ipv4>",
  },
  metalLbConfig: {
    addressPools: [{ pool: "pool-1", addresses: ["<private:lan-ipv4>-<private:lan-ipv4>"] }],
  },
};
