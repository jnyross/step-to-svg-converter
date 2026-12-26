import React, { useState, useCallback, useRef } from 'react';
import { 
  ThemeProvider, 
  createTheme, 
  CssBaseline, 
  Container, 
  Typography,
  AppBar,
  Toolbar,
  Grid,
  Alert,
  CircularProgress
} from '@mui/material';
import { Engineering } from '@mui/icons-material';
import FileUpload from './components/FileUpload';
import Viewer3D from './components/Viewer3D';
import ProfilePanel from './components/ProfilePanel';
import ExportPanel from './components/ExportPanel';
import { 
  StepFile, 
  ProfileConfig, 
  SvgExportConfig, 
  ExtractedProfile,
  DEFAULT_SVG_CONFIG 
} from './types';
import type { BufferGeometry } from 'three';

const theme = createTheme({
  palette: {
    mode: 'light',
    primary: {
      main: '#1976d2',
    },
    secondary: {
      main: '#dc004e',
    },
  },
});

interface LoadedPart {
  file: StepFile;
  geometry: BufferGeometry;
  profiles: ExtractedProfile[];
}

const failureMessages = {
  upload: 'Failed to process STEP file',
  extract: 'Failed to extract profile',
  export: 'Failed to export SVG'
};

type Operation = keyof typeof failureMessages;

function App() {
  const [part, setPart] = useState<LoadedPart | null>(null);
  const [pending, setPending] = useState<Operation | null>(null);
  const active = useRef<symbol | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isLoading = pending === 'upload' || pending === 'extract';
  
  // 3D Viewer state
  const [renderMode] = useState<'wireframe' | 'solid' | 'translucent'>('solid');
  const [showCuttingPlane, setShowCuttingPlane] = useState(true);
  
  // Profile configuration
  const [profileConfig, setProfileConfig] = useState<ProfileConfig>({
    planeType: 'XY',
    position: 0,
    normal: { x: 0, y: 0, z: 1 },
    origin: { x: 0, y: 0, z: 0 },
    tolerance: 0.01,
    simplification: true
  });
  
  // Export configuration
  const [exportConfig, setExportConfig] = useState<SvgExportConfig>(DEFAULT_SVG_CONFIG);

  // Dropzone may deliver another accepted file before the disabled state renders.
  // Only the latest operation may publish a result, report an error or unlock the UI.
  const runOperation = useCallback(async (
    operation: Operation,
    work: (isCurrent: () => boolean) => Promise<void>
  ) => {
    if (active.current && operation !== 'upload') return;
    const token = Symbol(operation);
    active.current = token;
    const isCurrent = () => active.current === token;
    setPending(operation);
    setError(null);

    try {
      await work(isCurrent);
    } catch (err) {
      if (!isCurrent()) return;
      setError(err instanceof Error ? err.message : failureMessages[operation]);
      console.error(failureMessages[operation], err);
    } finally {
      if (isCurrent()) {
        active.current = null;
        setPending(null);
      }
    }
  }, []);

  const handleFileUpload = useCallback((file: File) => runOperation('upload', async isCurrent => {
    const { parseStepFile, extractCartesianPoints, generateDetailedGeometry } =
      await import('./utils/stepParser');
    const stepFile = await parseStepFile(file);
    if (!isCurrent()) return;

    const content = await file.text();
    if (!isCurrent()) return;
    const geometry = generateDetailedGeometry(content, extractCartesianPoints(content));

    // Keep the previous part intact until both reads and geometry generation succeed.
    setPart({ file: stepFile, geometry, profiles: [] });
    const { center } = stepFile.boundingBox;
    const positions = { XY: center.z, XZ: center.y, YZ: center.x, CUSTOM: 0 };
    setProfileConfig(prev => ({
      ...prev,
      position: positions[prev.planeType],
      origin: center
    }));
  }), [runOperation]);

  const handleExtractProfile = () => {
    if (!part) return;
    runOperation('extract', async isCurrent => {
      const { extractProfile } = await import('./utils/profileExtractor');
      if (!isCurrent()) return;
      const profile = extractProfile(part.geometry, profileConfig);
      setPart({ ...part, profiles: [...part.profiles, profile] });
    });
  };

  const handleExport = () => {
    if (!part?.profiles.length) return;
    runOperation('export', async isCurrent => {
      const { downloadSvg } = await import('./utils/svgExporter');
      if (isCurrent()) downloadSvg(part.profiles, exportConfig, part.file.filename);
    });
  };

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
        {/* App Bar */}
        <AppBar position="static">
          <Toolbar>
            <Engineering style={{ marginRight: 16 }} />
            <Typography variant="h6" component="div" style={{ flexGrow: 1 }}>
              STEP to SVG Converter for Shaper Origin
            </Typography>
            {part && (
              <Typography noWrap title={part.file.filename}>
                Loaded {part.file.filename}
              </Typography>
            )}
          </Toolbar>
        </AppBar>

        {/* Main Content */}
        <Container maxWidth={false} style={{ flexGrow: 1, paddingTop: 16, paddingBottom: 16 }}>
          {/* File Upload */}
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
            <FileUpload onFileUpload={handleFileUpload} disabled={pending !== null} />
          </div>

          {/* Error Display */}
          {error && (
            <Alert severity="error" style={{ marginBottom: 16 }} onClose={() => setError(null)}>
              {error}
            </Alert>
          )}

          {/* Loading Indicator */}
          {isLoading && (
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
              <CircularProgress />
            </div>
          )}

          {/* Main Interface */}
          {part && (
            <Grid container spacing={2} style={{ height: 'calc(100vh - 200px)' }} data-testid="main-grid">
              {/* 3D Viewer */}
              <Grid item xs={12} md={8}>
                <Viewer3D
                  geometry={part.geometry}
                  boundingBox={part.file.boundingBox}
                  cuttingPlane={{
                    position: profileConfig.position,
                    normal: profileConfig.normal,
                    visible: showCuttingPlane
                  }}
                  renderMode={renderMode}
                />
              </Grid>

              {/* Profile Panel */}
              <Grid item xs={12} md={4}>
                <ProfilePanel
                  config={profileConfig}
                  onConfigChange={setProfileConfig}
                  boundingBox={part.file.boundingBox}
                  onExtractProfile={handleExtractProfile}
                  disabled={pending !== null}
                  showCuttingPlane={showCuttingPlane}
                  onToggleCuttingPlane={() => setShowCuttingPlane(!showCuttingPlane)}
                />
              </Grid>
            </Grid>
          )}
        </Container>

        {/* Export Panel */}
        {part && (
          <ExportPanel
            config={exportConfig}
            onConfigChange={setExportConfig}
            profiles={part.profiles}
            onExport={handleExport}
            disabled={isLoading}
            isExporting={pending === 'export'}
          />
        )}
      </div>
    </ThemeProvider>
  );
}

export default App;
