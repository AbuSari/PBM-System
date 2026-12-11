# صورة الـ API للنشر على Render (أو أي استضافة حاويات).
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY src/Pbm.Api/Pbm.Api.csproj src/Pbm.Api/
RUN dotnet restore src/Pbm.Api/Pbm.Api.csproj
COPY src/Pbm.Api/ src/Pbm.Api/
RUN dotnet publish src/Pbm.Api/Pbm.Api.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
ENV ASPNETCORE_ENVIRONMENT=Production \
    DOTNET_EnableDiagnostics=0
COPY --from=build /app .
# مستخدم غير جذري توفّره صور .NET الرسمية.
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "Pbm.Api.dll"]
