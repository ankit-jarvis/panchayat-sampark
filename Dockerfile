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
RUN node -e "const fs=require('fs');const req=['meta.json','acs.json','districts.json','pc.json','panchayat.json','labels.json','villages-index.json','village-network-index.json'];const miss=req.filter(f=>!fs.existsSync(require('path').join('build',f)));if(miss.length){console.error('Missing required build files: '+miss.join(', '));console.error('Run \"npm run data\" locally and redeploy with build/ included.');process.exit(1);}req.forEach(f=>{const s=fs.statSync(require('path').join('build',f)).size; if(!s){console.error('Empty build file: '+f); process.exit(1);} console.log('OK',f,s+'B');});console.log('All 8 required JSON files are present.');"

# Remove dev-only dependencies from the runtime image.
RUN npm prune --omit=dev && npm cache clean --force

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080
EXPOSE 8080

# Start the server (dataset files must already exist in build/).
CMD ["node", "server.mjs"]
