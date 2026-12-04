# Preview and live quota reconciliation

Use **Preview built version** on an imported React/Vite workspace containing a built `dist/index.html` in its detected source directory. Ordinary preview continues to build from source when enabled. The compiled frontend must use URLs compatible with the Gateway preview relay.

Run `python -m scripts.reconcile_workspace_quotas --username testuser` from the backend with the live Gateway Python environment and configuration. This reports mismatches without applying changes. Add `--apply` in the privileged host maintenance context to set both limits and verify the directory's reported capacity. The application process does not need quota privileges.

Integrate the command with the existing privileged quota maintenance job after initial project ID provisioning, using the same workspace root and database as Gateway. The reconciler updates existing uniquely tagged account directories. Provisioning new project IDs remains the responsibility of the existing provisioner. Use the same lock as the provisioner when scheduling. Verify using the scoped dry run before scheduling an all-account reconciliation.
