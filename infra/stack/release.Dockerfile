# One small image that describes a release. Deploying is naming its digest, so a release cannot change afterwards.
# .github/scripts/release.sh writes images.env.
FROM scratch
COPY compose.yml settings.txt images.env check.sh /
CMD ["none"]
