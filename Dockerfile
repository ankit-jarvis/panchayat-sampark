FROM node:20-slim
WORKDIR /app

# Install dependencies. Skip postinstall here because scripts/ is copied next;
# we run the vendor step explicitly after the full source is in place.
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

# Copy the application (including prebuilt build/ when present in the build context).
COPY . .

# Recreate the browser vendor files (normally done by postinstall).
RUN node scripts/vendor.mjs

# Generate dataset during image build (before app startup).
# - If raw Data/ sources are in the build context, regenerate build/.
# - If raw sources are omitted (recommended), use the prebuilt build/ that was copied in.
RUN if [ -f scripts/build-data.mjs ] && { [ -d Data ] || [ -f "vb_soi_up.GeoJSON" ]; }; then \
      echo "Raw data detected; running npm run data..."; \
      npm run data; \
    else \
      echo "No raw Data/ in context; using prebuilt build/ artifacts (expected for Cloud Run deploy)."; \
    fi

# Verify the eight required JSON files exist in the final image.
# These are prebuilt by `npm run data` and must be present in the build context.
# For Cloud Build triggers (repo source), build/ must be committed to git.
# For local `gcloud run deploy --source .`, .gcloudignore must include build/.
RUN node -e "const fs=require('fs');const path=require('path');const dir='build';const req=['meta.json','acs.json','districts.json','pc.json','panchayat.json','labels.json','villages-index.json','village-network-index.json'];if(!fs.existsSync(dir)){console.error('Missing build/ directory. Run \"npm run data\" locally, commit the generated build/ directory, then redeploy.');console.error('If using a Cloud Build trigger, build/ must be tracked in git (it must not be gitignored).');process.exit(1);}const miss=req.filter(f=>!fs.existsSync(path.join(dir,f)));if(miss.length){console.error('Missing required build files: '+miss.join(', '));console.error('Run \"npm run data\" locally, commit the generated build/ directory, then redeploy.');console.error('If using a Cloud Build trigger, build/ must be tracked in git (it must not be gitignored).');process.exit(1);}req.forEach(f=>{const s=fs.statSync(path.join(dir,f)).size; if(!s){console.error('Empty build file: '+f); process.exit(1);} console.log('OK',f,s+'B');});console.log('All 8 required JSON files are present.');"

# Remove dev-only dependencies from the runtime image.
RUN npm prune --omit=dev && npm cache clean --force

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080
EXPOSE 8080

# Start the server (dataset files must already exist in build/).
CMD ["node", "server.mjs"]
