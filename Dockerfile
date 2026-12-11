# TelemetryApi — ASP.NET Core API image (used by deploy/compose.yaml).
# Build context = repo root; .dockerignore keeps dashboard/, firmware/, simulator/ out.

FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY TelemetryApi.csproj ./
RUN dotnet restore TelemetryApi.csproj
COPY . ./
RUN dotnet publish TelemetryApi.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:8.0
WORKDIR /app
COPY --from=build /app ./
# The aspnet:8.0 image listens on 8080 by default (ASPNETCORE_HTTP_PORTS=8080).
EXPOSE 8080
ENTRYPOINT ["dotnet", "TelemetryApi.dll"]
