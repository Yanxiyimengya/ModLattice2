import java.io.*;
import java.util.jar.*;
import java.util.zip.*;
import LZMA.LzmaInputStream;
import net.minecraftforge.fml.repackage.com.nothome.delta.GDiffPatcher;

// The 1.12 client applies Forge patches via LaunchWrapper. Apply the same
// patches to the local compile classpath, never to the user's installation.
class Patch12 {
    public static void main(String[] args)throws Exception{
        try(JarFile forge=new JarFile(args[0]);JarFile client=new JarFile(args[1])){
            ByteArrayOutputStream buffer=new ByteArrayOutputStream();
            try(JarOutputStream jar=new JarOutputStream(buffer)){
                Pack200.newUnpacker().unpack(new LzmaInputStream(forge.getInputStream(forge.getEntry("binpatches.pack.lzma"))),jar);
            }
            try(JarInputStream patches=new JarInputStream(new ByteArrayInputStream(buffer.toByteArray()));
                JarOutputStream output=new JarOutputStream(new FileOutputStream(args[2]))){
                JarEntry e;
                while((e=patches.getNextJarEntry())!=null){
                    if(!e.getName().startsWith("binpatch/client/")||!e.getName().endsWith(".binpatch"))continue;
                    DataInputStream in=new DataInputStream(patches);
                    in.readUTF();
                    String source=in.readUTF().replace('.','/')+".class";
                    in.readUTF();
                    byte[] original={};
                    if(in.readBoolean()){
                        int sum=in.readInt();
                        JarEntry file=client.getJarEntry(source);
                        original=new byte[(int)file.getSize()];
                        try(DataInputStream data=new DataInputStream(client.getInputStream(file))){data.readFully(original);}
                        Adler32 check=new Adler32();
                        check.update(original);
                        if((int)check.getValue()!=sum)throw new IOException(source);
                    }
                    byte[] patch=new byte[in.readInt()];
                    in.readFully(patch);
                    output.putNextEntry(new JarEntry(source));
                    output.write(new GDiffPatcher().patch(original,patch));
                    output.closeEntry();
                }
            }
        }
    }
}
